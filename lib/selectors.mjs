/**
 * Centralized selectors and bilingual (EN / ZH) patterns for Google Flow
 * (https://labs.google/fx/tools/flow -> https://flow.google.com).
 */

export const FLOW_HOST_RE = /(labs\.google|flow\.google)/i;

export const AUTH_HOST_RE = /accounts\.google\.com/i;

export const SIGN_IN_TEXT_RE =
  /^(sign in|log in|sign in with google|create with flow|get started|登录|使用\s*google\s*账号登录|登入)$/i;

export const CHALLENGE_TEXT_RE =
  /unusual traffic|verify it'?s you|i'?m not a robot|verify you are human|人机身份验证|异常流量|确认您不是机器人|請完成驗證|安全驗證/i;

export const CREDITS_BLOCK_RE =
  /insufficient credits|out of credits|not enough credits|no credits left|upgrade to continue|buy credits|add credits|quota exceeded|积分不足|点数不足|额度不足|升级订阅|购买积分/i;

export const PROJECT_URL_RE = /\/project\/[^/?#]+/i;

export const HOME_BUTTON_SELECTORS = [
  'button[aria-label="首页"]',
  'button[aria-label*="Home" i]',
  'a[aria-label*="Home" i]',
];

export const NEW_PROJECT_RE = /new project|create project|新建项目|创建项目|新项目|建立專案/i;

export const NEW_PROJECT_SELECTORS = [
  'button[aria-label*="New project" i]',
  'a[aria-label*="New project" i]',
  'button[aria-label*="新建项目"]',
  'a[aria-label*="新建项目"]',
  '[data-testid*="new-project" i]',
];

export const AGENT_TOGGLE_SELECTORS = [
  'button[aria-label="Flow 智能体"][aria-pressed="true"]',
  'button[aria-label*="Flow agent" i][aria-pressed="true"]',
];

export const IMAGE_MODE_RE =
  /^(?:image\s+)?(images?|create images?|image|图片|图像|生成图片|製作圖片)$/i;

export const VIDEO_MODE_RE =
  /^(?:(?:videocam|movie)\s+)?(videos?|text to video|frames to video|ingredients to video|video|视频|生成视频|影片)$/i;

export const IMAGE_SUMMARY_MODEL_RE = /(nano\s*banana|imagen)/i;

export const VIDEO_SUMMARY_MODEL_RE = /(veo|omni)/i;

export const MODE_TAB_SELECTORS = [
  'button[role="radio"].mat-button-toggle-button',
  'button[role="radio"]',
  '[role="tab"]',
  '[role="radio"]',
  'button[aria-pressed]',
  'button[aria-selected]',
  '[role="combobox"]',
];

export const SETTINGS_BUTTON_RE = /settings trigger|设置触发器|nano\s*banana|imagen|veo|omni/i;

export const SETTINGS_BUTTON_SELECTORS = [
  'button.settings-trigger-button',
  'button[aria-label="设置触发器"]',
  'button[aria-label*="Settings trigger" i]',
  'button[aria-label*="Tune" i]',
  '[data-testid*="settings-trigger" i]',
];

export const MODEL_PICKER_SELECTORS = [
  'button[aria-label="选择模型系列"]',
  'button[aria-label*="Select model" i]',
  'button[aria-label*="model" i]',
  'button[aria-label*="模型"]',
];

export const ASPECT_PICKER_SELECTORS = [
  'button.aspect-ratio-menu-trigger',
  'button[aria-label*="宽高比"]',
  'button[aria-label*="Aspect ratio" i]',
];

export const MODEL_ALIAS_MAP = {
  'nano-banana-3': /nano\s*banana\s*3\b/i,
  nb3: /nano\s*banana\s*3\b/i,
  'banana-3': /nano\s*banana\s*3\b/i,
  banana3: /nano\s*banana\s*3\b/i,
  'nano-banana-2-lite': /nano\s*banana\s*2\s*lite/i,
  'nb2-lite': /nano\s*banana\s*2\s*lite/i,
  'nano-banana-2.1': /nano\s*banana\s*2\.1/i,
  'nb2.1': /nano\s*banana\s*2\.1/i,
  'nano-banana-2': /nano\s*banana\s*2(?:\.1)?(?!\s*lite)/i,
  nb2: /nano\s*banana\s*2(?:\.1)?(?!\s*lite)/i,
  'nano-banana-pro': /nano\s*banana\s*pro/i,
  'nb-pro': /nano\s*banana\s*pro/i,
  'imagen-4': /imagen\s*4/i,
  imagen: /\bimagen\b/i,
};

export const GEN_RESOLUTION_MAP = {
  '1k': /^1k$/i,
  '2k': /^2k$/i,
};

export const THINKING_OPTION_MAP = {
  low: /^(低|low)$/i,
  medium: /^(中|medium|med)$/i,
  high: /^(高|high)$/i,
};

export const ASPECT_OPTION_MAP = {
  '8:1': /(?<![\d:])8\s*:\s*1(?![\d:])/i,
  '4:1': /(?<![\d:])4\s*:\s*1(?![\d:])/i,
  '21:9': /(?<![\d:])21\s*:\s*9(?![\d:])/i,
  '16:9': /(?:(?<![\d:])16\s*:\s*9(?![\d:])|landscape|widescreen|横屏|(?<!电影)宽屏)/i,
  '3:2': /(?<![\d:])3\s*:\s*2(?![\d:])/i,
  '4:3': /(?<![\d:])4\s*:\s*3(?![\d:])/i,
  '5:4': /(?<![\d:])5\s*:\s*4(?![\d:])/i,
  '1:8': /(?<![\d:])1\s*:\s*8(?![\d:])/i,
  '1:4': /(?<![\d:])1\s*:\s*4(?![\d:])/i,
  '9:16': /(?:(?<![\d:])9\s*:\s*16(?![\d:])|portrait|vertical|竖屏)/i,
  '2:3': /(?<![\d:])2\s*:\s*3(?![\d:])/i,
  '3:4': /(?<![\d:])3\s*:\s*4(?![\d:])/i,
  '4:5': /(?<![\d:])4\s*:\s*5(?![\d:])/i,
  '1:1': /(?:(?<![\d:])1\s*:\s*1(?![\d:])|square|方形|正方形|头像)/i,
};

export const OUTPUT_COUNT_SELECTORS = [
  'button[aria-label*="Outputs" i]',
  'button[aria-label*="Count" i]',
  'button[aria-label*="数量"]',
  'button[aria-label*="生成数量"]',
  '[data-testid*="outputs" i]',
];

export const ADD_REFERENCE_SELECTORS = [
  'button.add-menu-trigger',
  'button[aria-label="在提示框中添加素材"]',
  'button[aria-label*="Add" i][aria-label*="prompt" i]',
  'button[aria-label*="Add image" i]',
  'button[aria-label*="Add ingredient" i]',
  'button[aria-label*="Ingredient" i]',
  'button[aria-label*="添加素材"]',
  'button[aria-label*="添加图片"]',
  'button[aria-label*="上传"]',
  '[data-testid*="ingredient" i]',
  '[data-testid*="upload" i]',
];

export const UPLOAD_MENU_FILE_ITEM_RE =
  /upload\s*media|上传媒体|upload|from computer|from device|choose file|add image|上传|从设备上传|本地上传|选择文件/i;

export const UPLOAD_CONSENT_AGREE_RE = /^(我同意|同意|i agree|agree|accept)$/i;

export const UPLOADED_TAB_RE = /^(drive_folder_upload\s*)?(上传的内容|uploaded|uploads)$/i;

export const UPLOADING_TEXT_RE = /正在上传|uploading|\b\d{1,3}%/i;

export const PROMPT_CHIP_IMAGE_SELECTOR = 'img.chip-image';

export const FILE_INPUT_SELECTORS = ['input[type="file"]'];

export const ADD_TO_PROMPT_RE =
  /add to prompt|use as ingredient|use as reference|add as ingredient|添加到提示|添加到提示词|用作参考|设为参考|加入提示词|添加到提示框/i;

export const TILE_MORE_BUTTON_SELECTORS = [
  'button[aria-label="更多选项"]',
  'button[aria-label*="More options" i]',
  'button[aria-label*="More" i]',
  'button.mat-mdc-menu-trigger',
];

export const COMPOSER_SELECTORS = [
  'div[contenteditable="true"][role="textbox"]',
  'textarea[placeholder*="Generate" i]',
  'textarea[placeholder*="Describe" i]',
  'textarea[placeholder*="prompt" i]',
  'textarea',
  '[contenteditable="true"]',
];

export const GENERATE_BUTTON_SELECTORS = [
  'button.generate-icon-button',
  'button[aria-label="开始生成"]',
  'button[type="submit"]',
  'button[aria-label*="Generate" i]',
  'button[aria-label*="Create" i]',
  'button[aria-label*="生成"]',
  '[data-testid*="submit" i]',
  '[data-testid*="generate" i]',
];

export const GENERATING_INDICATOR_SELECTORS = [
  '[role="progressbar"]',
  '[aria-busy="true"]',
  'mat-spinner',
  'mat-progress-spinner',
  'button[aria-label*="Cancel" i]',
  'button[aria-label*="Stop" i]',
  'button[aria-label*="取消"]',
  'button[aria-label*="停止"]',
  '.loading',
  '.spinner',
];

export const GRID_TILE_SELECTORS = [
  'flow-grid-tile-container',
  'flow-image-tile',
];

export const SNACKBAR_AND_ALERT_SELECTORS = [
  'mat-snack-bar-container',
  '.mat-mdc-snack-bar-label',
  'simple-snack-bar',
  '[role="alert"]',
  '[role="status"]',
  '[aria-live="assertive"]',
  '[aria-live="polite"]',
  '.error',
];

export const POLICY_BLOCK_RE =
  /policy|violat|safety|guideline|person|people|human|face|minor|child|nsfw|restricted|prohibited|can'?t generate.*(person|people|face|policy)|违反|政策|准则|安全|人像|人物|真人|面部|未成年|敏感|受限|违规/i;

export const GENERATION_FAILURE_TEXT_RE =
  /couldn'?t generate|failed to generate|generation failed|unable to generate|something went wrong|try again|error generating|无法生成|生成失败|未能生成|出了点问题|发生错误|请重试/i;

export const GENERATED_IMAGE_SELECTORS = [
  'flow-image-tile img',
  'flow-grid-tile-container img',
  'img[src*="/asb/"]',
  'main img',
  '[role="main"] img',
  'img[src^="https://lh3.googleusercontent.com/"]',
  'img[src*="storage.googleapis.com"]',
  'img[src^="blob:"]',
  'img[src^="data:image/"]',
];

export const DOWNLOAD_BUTTON_RE = /download|save|下载|保存/i;

export const DOWNLOAD_BUTTON_SELECTORS = [
  'button[aria-label*="Download" i]',
  'button[aria-label*="Save" i]',
  'button[aria-label*="下载"]',
  'button[aria-label*="保存"]',
  'a[download]',
  '[data-testid*="download" i]',
];

export const RESOLUTION_OPTION_MAP = {
  '4k': /\b4k\b|ultra|4096/i,
  '2k': /\b2k\b|2048/i,
  '1k': /\b1k\b|1024/i,
  max: /原始尺寸|original|\b1k\b|\b2k\b|\b4k\b|highest|原图/i,
};

export const PROJECT_MENU_SELECTORS = [
  'button[aria-label="更多项目选项"]',
  'button[aria-label*="More project" i]',
  'button[aria-label*="Project options" i]',
  'button[aria-label*="More" i]',
  'button[aria-label*="更多"]',
];

export const DELETE_PROJECT_SKIP_RE = /view trash|open trash|查看回收站|打开回收站/i;

export const DELETE_PROJECT_RE =
  /^(?:(?:delete|delete_forever)\s+)?(delete project|move to trash|delete|删除项目|移至回收站|删除)$/i;
