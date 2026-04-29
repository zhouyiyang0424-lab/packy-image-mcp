import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const PACKY_BASE_URL = 'https://www.packyapi.com/v1';
const server = new McpServer({
  name: 'packy-image-mcp',
  version: '1.1.0'
});

const baseSchema = {
  output_path: z.string().optional().describe('输出文件路径，相对当前项目目录，例如 public/hero/scene.png。多图时可用 {index} 占位。'),
  size: z.enum(['auto', '1024x1024', '1536x1024', '1024x1536', '2048x2048', '2048x1152', '3840x2160', '2160x3840']).optional().describe('图片尺寸。'),
  quality: z.enum(['auto', 'low', 'medium', 'high']).optional().describe('图片质量。'),
  output_format: z.enum(['png', 'jpeg', 'webp']).optional().describe('输出格式。'),
  n: z.number().int().min(1).max(4).optional().describe('生成数量，默认 1。'),
  model: z.literal('gpt-image-2').optional().describe('默认固定为 gpt-image-2。')
};

function expandHome(filePath) {
  if (!filePath) return filePath;
  if (filePath === '~') return os.homedir();
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readKeyFile() {
  const keyFile = path.join(os.homedir(), '.codex', 'packy-image.key');
  if (!(await fileExists(keyFile))) {
    return null;
  }

  const value = (await fs.readFile(keyFile, 'utf8')).trim();
  return value || null;
}

async function resolveApiKey() {
  const envCandidates = [
    process.env.PACKY_IMAGE_API_KEY,
    process.env.PACKY_SORA_API_KEY,
    process.env.OPENAI_API_KEY
  ];

  for (const candidate of envCandidates) {
    if (candidate && candidate.trim()) {
      return candidate.trim();
    }
  }

  return await readKeyFile();
}

function ensureInsideCwd(targetPath) {
  const cwd = process.cwd();
  const resolved = path.resolve(cwd, targetPath);
  const relative = path.relative(cwd, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('output_path 必须位于当前项目目录内，建议使用 public/xxx.png 这样的相对路径。');
  }
  return resolved;
}

function buildOutputPaths(outputPath, count) {
  const expanded = expandHome(outputPath);
  const hasPlaceholder = expanded.includes('{index}');
  const ext = path.extname(expanded) || '.png';
  const baseWithoutExt = expanded.slice(0, expanded.length - ext.length);

  return Array.from({ length: count }, (_, index) => {
    const order = index + 1;
    if (hasPlaceholder) {
      return ensureInsideCwd(expanded.replaceAll('{index}', String(order)));
    }
    if (count === 1) {
      return ensureInsideCwd(expanded);
    }
    return ensureInsideCwd(`${baseWithoutExt}-${order}${ext}`);
  });
}

async function ensureParentDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

function extractMarkdownUrls(content) {
  const matches = [...content.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/g)];
  return matches.map((match) => match[1]);
}

async function fetchJson(apiKey, payload) {
  const response = await fetch(`${PACKY_BASE_URL}/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`PackyAPI 返回了非 JSON 响应：${text.slice(0, 300)}`);
  }

  if (!response.ok) {
    const message = json?.error?.message || json?.message || text;
    throw new Error(`PackyAPI 请求失败（${response.status}）：${message}`);
  }

  return json;
}

async function downloadToFile(url, outputPath) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`下载图片失败（${response.status}）：${url}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  await ensureParentDir(outputPath);
  await fs.writeFile(outputPath, Buffer.from(arrayBuffer));
}

async function writeBase64ToFile(base64Data, outputPath) {
  await ensureParentDir(outputPath);
  await fs.writeFile(outputPath, Buffer.from(base64Data, 'base64'));
}

async function materializeImages(result, outputPaths) {
  if (Array.isArray(result?.data) && result.data.length > 0) {
    const items = result.data;
    await Promise.all(items.map(async (item, index) => {
      const outputPath = outputPaths[index];
      if (item?.b64_json) {
        await writeBase64ToFile(item.b64_json, outputPath);
        return;
      }
      if (item?.url) {
        await downloadToFile(item.url, outputPath);
        return;
      }
      throw new Error('PackyAPI data 项中既没有 b64_json，也没有 url。');
    }));

    return items.map((item, index) => ({
      outputPath: outputPaths[index],
      sourceUrl: item?.url || null
    }));
  }

  const markdownContent = result?.choices?.[0]?.message?.content;
  if (typeof markdownContent === 'string' && markdownContent.trim()) {
    const urls = extractMarkdownUrls(markdownContent);
    if (urls.length === 0) {
      throw new Error('Chat Completions 返回中没有找到图片链接。');
    }

    await Promise.all(urls.map((url, index) => downloadToFile(url, outputPaths[index])));
    return urls.map((url, index) => ({
      outputPath: outputPaths[index],
      sourceUrl: url
    }));
  }

  throw new Error('未识别的 PackyAPI 返回格式。');
}

function joinPrompt(parts) {
  return parts.filter(Boolean).join('\n');
}

function buildWebsiteImagePrompt({
  sceneType,
  subject,
  audience,
  usage,
  visualStyle,
  brandTone,
  environment,
  palette,
  composition,
  avoid = '',
  extra = ''
}) {
  return joinPrompt([
    `用途：${usage}`,
    `场景类型：${sceneType}`,
    audience ? `目标用户：${audience}` : '',
    `主体：${subject}`,
    brandTone ? `品牌气质：${brandTone}` : '',
    visualStyle ? `视觉风格：${visualStyle}` : '',
    palette ? `色彩倾向：${palette}` : '',
    environment ? `环境说明：${environment}` : '',
    composition ? `构图要求：${composition}` : '',
    '输出要求：画面干净，适合网站正式商用配图，细节自然，不要夸张失真，不要水印，不要文字，不要 Logo。',
    avoid ? `避免内容：${avoid}` : '',
    extra
  ]);
}

async function generateImage({
  prompt,
  outputPath,
  size = 'auto',
  quality = 'auto',
  outputFormat = 'png',
  n = 1,
  model = 'gpt-image-2'
}) {
  const apiKey = await resolveApiKey();
  if (!apiKey) {
    throw new Error('未找到 PackyAPI Key。请设置 PACKY_IMAGE_API_KEY / PACKY_SORA_API_KEY / OPENAI_API_KEY，或把 sora 分组令牌写入 ~/.codex/packy-image.key。');
  }

  const defaultName = `public/packy-generated/${Date.now()}.${outputFormat}`;
  const outputPaths = buildOutputPaths(outputPath || defaultName, n);
  const payload = {
    model,
    prompt,
    size,
    quality,
    output_format: outputFormat,
    response_format: 'b64_json',
    n
  };

  const result = await fetchJson(apiKey, payload);
  const saved = await materializeImages(result, outputPaths);

  return {
    content: [
      {
        type: 'text',
        text: [
          `已生成 ${saved.length} 张图片。`,
          `最终提示词：${prompt}`,
          ...saved.map((item, index) => `${index + 1}. ${item.outputPath}${item.sourceUrl ? `\n   来源: ${item.sourceUrl}` : ''}`)
        ].join('\n')
      }
    ],
    structuredContent: {
      images: saved,
      model,
      size,
      quality,
      output_format: outputFormat,
      count: saved.length,
      prompt
    }
  };
}

server.registerTool(
  'packy_generate_image',
  {
    description: '调用 PackyAPI 的 gpt-image-2 生成通用项目图片，并保存到当前项目目录内。',
    inputSchema: {
      prompt: z.string().min(1).describe('图片提示词，建议直接写清楚主体、风格、构图和用途。'),
      ...baseSchema
    }
  },
  async ({ prompt, output_path, size = 'auto', quality = 'auto', output_format = 'png', n = 1, model = 'gpt-image-2' }) =>
    generateImage({
      prompt,
      outputPath: output_path,
      size,
      quality,
      outputFormat: output_format,
      n,
      model
    })
);

server.registerTool(
  'packy_generate_hero_image',
  {
    description: '生成官网首屏 Hero 配图，适合横幅、首屏背景、品牌视觉头图。',
    inputSchema: {
      subject: z.string().min(1).describe('首屏核心主体，例如“现代心理咨询室”“实验室设备展示”“医疗服务团队”。'),
      brand_tone: z.string().optional().describe('品牌气质，例如“专业、克制、可信赖、明亮”。'),
      audience: z.string().optional().describe('目标人群，例如“企业客户”“家长”“医疗机构采购负责人”。'),
      visual_style: z.string().optional().describe('视觉风格，例如“真实摄影感”“高级 3D 插画”“极简产品广告图”。'),
      palette: z.string().optional().describe('色彩方向，例如“浅蓝灰白”“暖米色与木质感”。'),
      avoid: z.string().optional().describe('明确不要出现的元素。'),
      ...baseSchema
    }
  },
  async ({
    subject,
    brand_tone = '专业、可信赖、克制、现代',
    audience = '官网访问者',
    visual_style = '真实摄影感与商业宣传图结合',
    palette = '干净、明亮、适合网页阅读的中低饱和配色',
    avoid = '不要拥挤人物，不要夸张特效，不要文字，不要 UI 截图',
    output_path,
    size = '2048x1152',
    quality = 'high',
    output_format = 'png',
    n = 1,
    model = 'gpt-image-2'
  }) => {
    const prompt = buildWebsiteImagePrompt({
      sceneType: '官网首屏 Hero',
      subject,
      audience,
      usage: '网站首屏横幅配图',
      visualStyle: visual_style,
      brandTone: brand_tone,
      palette,
      environment: '强调品牌专业度和第一印象，画面留有安全留白，适合叠加标题和按钮',
      composition: '横向构图，主体明确，左右留白充足，避免信息拥挤',
      avoid
    });

    return generateImage({
      prompt,
      outputPath: output_path,
      size,
      quality,
      outputFormat: output_format,
      n,
      model
    });
  }
);

server.registerTool(
  'packy_generate_section_image',
  {
    description: '生成官网普通内容区块配图，适合解决方案、服务介绍、价值说明等模块。',
    inputSchema: {
      section_name: z.string().min(1).describe('区块名称，例如“服务流程”“产品优势”“心理测评介绍”。'),
      subject: z.string().min(1).describe('区块核心画面主体。'),
      page_goal: z.string().optional().describe('该区块要传达的业务目标。'),
      visual_style: z.string().optional().describe('视觉风格。'),
      aspect_hint: z.enum(['square', 'landscape', 'portrait']).optional().describe('比例倾向。'),
      avoid: z.string().optional().describe('明确不要出现的元素。'),
      ...baseSchema
    }
  },
  async ({
    section_name,
    subject,
    page_goal = '辅助解释页面内容并提升信任感',
    visual_style = '真实商业配图，简洁自然',
    aspect_hint = 'landscape',
    avoid = '不要文字，不要图标拼贴，不要复杂背景噪声',
    output_path,
    size,
    quality = 'high',
    output_format = 'png',
    n = 1,
    model = 'gpt-image-2'
  }) => {
    const resolvedSize = size || (aspect_hint === 'square' ? '1024x1024' : aspect_hint === 'portrait' ? '1024x1536' : '1536x1024');
    const prompt = buildWebsiteImagePrompt({
      sceneType: `官网内容区块：${section_name}`,
      subject,
      usage: '页面内容区块配图',
      visualStyle: visual_style,
      environment: `服务于“${page_goal}”这个页面目标，画面信息简洁，易于与文案并排展示`,
      composition: `以 ${aspect_hint} 构图为主，主体清晰，适合网页模块排版`,
      avoid
    });

    return generateImage({
      prompt,
      outputPath: output_path,
      size: resolvedSize,
      quality,
      outputFormat: output_format,
      n,
      model
    });
  }
);

server.registerTool(
  'packy_generate_product_scene',
  {
    description: '生成产品或设备的展示图、场景图，适合产品详情页、解决方案页和宣传页。',
    inputSchema: {
      product_name: z.string().min(1).describe('产品名称。'),
      product_type: z.string().min(1).describe('产品类型，例如“心理沙盘设备”“医疗检测仪”“教育硬件”。'),
      usage_scene: z.string().min(1).describe('使用场景，例如“咨询室”“校园心理中心”“医院接待区”。'),
      visual_style: z.string().optional().describe('视觉风格。'),
      avoid: z.string().optional().describe('明确不要出现的元素。'),
      ...baseSchema
    }
  },
  async ({
    product_name,
    product_type,
    usage_scene,
    visual_style = '商业产品摄影感，真实材质，干净布光',
    avoid = '不要错误品牌标识，不要文字贴片，不要畸形透视',
    output_path,
    size = '1536x1024',
    quality = 'high',
    output_format = 'png',
    n = 1,
    model = 'gpt-image-2'
  }) => {
    const prompt = buildWebsiteImagePrompt({
      sceneType: '产品场景展示',
      subject: `${product_name}，属于${product_type}`,
      usage: '产品详情页与营销页配图',
      visualStyle: visual_style,
      environment: `展示在${usage_scene}中的自然使用场景，同时保留产品主体识别度`,
      composition: '突出产品主体，保证材质和结构清晰，兼顾环境氛围',
      avoid
    });

    return generateImage({
      prompt,
      outputPath: output_path,
      size,
      quality,
      outputFormat: output_format,
      n,
      model
    });
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
