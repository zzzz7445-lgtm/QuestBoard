const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'data', 'config.json');

const DEFAULTS = {
  slack: {
    botToken: '',
    appToken: '',
  },
  ai: {
    provider: 'none',   // 'none' | 'gpt' | 'gemini'
    gptKey: '',
    geminiKey: '',
  },
  hotkey: {
    mod: 'Ctrl+Shift',
    key: 'Q',
  },
  font: 'Jua',
  cardStyle: 'C',
};

function load() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return {
        slack: { ...DEFAULTS.slack, ...(raw.slack || {}) },
        ai: { ...DEFAULTS.ai, ...(raw.ai || {}) },
        hotkey: { ...DEFAULTS.hotkey, ...(raw.hotkey || {}) },
        font: raw.font || DEFAULTS.font,
        cardStyle: raw.cardStyle || DEFAULTS.cardStyle,
      };
    }
  } catch (_) {}
  return JSON.parse(JSON.stringify(DEFAULTS));
}

function save(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

module.exports = { load, save };
