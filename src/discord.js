import fetch from 'node-fetch';
import { config } from './config.js';

export async function notify(text) {
  // Always log to console
  console.log(`[DISCORD] ${text}`);
  
  if (!config.discordWebhook) return;
  
  try {
    await fetch(config.discordWebhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: text }),
    });
  } catch (e) {
    console.error('[DISCORD] Failed to send:', e.message);
  }
}
