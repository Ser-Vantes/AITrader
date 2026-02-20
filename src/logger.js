// src/logger.js
// Simple logger that wraps console methods

const levels = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const currentLevel = levels.info;

function format(level, meta, message) {
  const timestamp = new Date().toISOString();
  const metaStr = meta && Object.keys(meta).length > 0 ? JSON.stringify(meta) : '';
  return `[${timestamp}] ${level.toUpperCase()}: ${message} ${metaStr}`;
}

export const log = {
  debug(meta, message) {
    if (currentLevel <= levels.debug) {
      console.log(format('debug', meta, message));
    }
  },
  
  info(meta, message) {
    if (currentLevel <= levels.info) {
      console.log(format('info', meta, message));
    }
  },
  
  warn(meta, message) {
    if (currentLevel <= levels.warn) {
      console.warn(format('warn', meta, message));
    }
  },
  
  error(meta, message) {
    if (currentLevel <= levels.error) {
      console.error(format('error', meta, message));
    }
  },
};
