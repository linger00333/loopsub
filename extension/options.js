'use strict';
const PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-turbo' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  custom: { baseUrl: '', model: '' }
};
const $ = id => document.getElementById(id);
function status(text, ok) {
  $('status').textContent = text;
  $('status').style.color = ok ? '#16a34a' : '#dc2626';
}
async function load() {
  const { aiSettings } = await chrome.storage.local.get('aiSettings');
  if (aiSettings) {
    $('preset').value = aiSettings.preset || 'deepseek';
    $('baseUrl').value = aiSettings.baseUrl || '';
    $('model').value = aiSettings.model || '';
    $('apiKey').value = aiSettings.apiKey || '';
  } else {
    $('baseUrl').value = PRESETS.deepseek.baseUrl;
    $('model').value = PRESETS.deepseek.model;
  }
}
$('preset').addEventListener('change', () => {
  const p = PRESETS[$('preset').value];
  if (p.baseUrl) $('baseUrl').value = p.baseUrl;
  if (p.model) $('model').value = p.model;
});
async function collect() {
  return {
    preset: $('preset').value,
    baseUrl: $('baseUrl').value.trim().replace(/\/$/, ''),
    model: $('model').value.trim(),
    apiKey: $('apiKey').value.trim()
  };
}
async function ensurePermission(baseUrl) {
  try {
    const origin = new URL(baseUrl).origin + '/*';
    const has = await chrome.permissions.contains({ origins: [origin] });
    if (!has) return await chrome.permissions.request({ origins: [origin] });
    return true;
  } catch (e) { return false; }
}
$('save').addEventListener('click', async () => {
  const s = await collect();
  if (!s.baseUrl || !s.model) return status('请填写接口地址和模型名', false);
  if (!(await ensurePermission(s.baseUrl))) return status('未授予访问该接口的权限，无法调用 AI', false);
  await chrome.storage.local.set({ aiSettings: s });
  status('✓ 已保存。回视频页点一个词试试 AI 语境释义。', true);
});
$('test').addEventListener('click', async () => {
  const s = await collect();
  if (!s.baseUrl || !s.model) return status('请先填写接口地址和模型名', false);
  if (!(await ensurePermission(s.baseUrl))) return status('未授予访问该接口的权限', false);
  status('测试中…', true);
  const resp = await chrome.runtime.sendMessage({
    type: 'aiExplain', word: 'bank', sentence: 'We sat on the bank of the river.', settings: s
  }).catch(e => ({ error: String(e) }));
  if (resp && resp.ok) status('✓ 连接成功，AI 返回：' + resp.data.contextMeaning, true);
  else status('✕ 失败：' + ((resp && resp.error) || '未知错误'), false);
});
load();
