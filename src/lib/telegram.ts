import { serviceClient } from './family-link';
import { markOrdersChanged } from './reminders.js';

// Order alerts (new order, confirmation slip, edit, cancel). Each one also counts as
// "changed after 6 PM" for the daily reminder.
export async function sendTelegramMessage(message: string): Promise<void> {
  const db = serviceClient();
  if (db) await markOrdersChanged(db);

  const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || import.meta.env.TELEGRAM_BOT_TOKEN;
  const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || import.meta.env.TELEGRAM_CHAT_ID;

  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log('Telegram Bot Token or Chat ID not configured. Notification skipped.');
    return;
  }

  const telegramUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const chatIds = TELEGRAM_CHAT_ID.split(',').map(id => id.trim()).filter(id => id !== '');

  for (const chatId of chatIds) {
    try {
      const resp = await fetch(telegramUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: message,
          parse_mode: 'HTML'
        })
      });
      if (!resp.ok) {
        const errBody = await resp.text();
        console.error(`Telegram bot API error for chat ID ${chatId}:`, errBody);
      } else {
        console.log(`Telegram notification sent successfully to chat ID ${chatId}.`);
      }
    } catch (err) {
      console.error(`Failed to send Telegram notification to chat ID ${chatId}:`, err);
    }
  }
}

// A photo with an HTML caption (max 1024 characters), e.g. a customer's payment screenshot.
// Not counted as an order change for the daily reminder. Never throws.
// Returns true when at least one chat got it.
export async function sendTelegramPhoto(photo: Uint8Array, mime: string, caption: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN || import.meta.env.TELEGRAM_BOT_TOKEN;
  const chatIdsRaw = process.env.TELEGRAM_CHAT_ID || import.meta.env.TELEGRAM_CHAT_ID;
  if (!token || !chatIdsRaw) {
    console.log('Telegram Bot Token or Chat ID not configured. Photo skipped.');
    return false;
  }
  let delivered = false;
  const chatIds = chatIdsRaw.split(',').map((id: string) => id.trim()).filter(Boolean);
  for (const chatId of chatIds) {
    try {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', caption); // callers keep the visible text within 1024 (slicing HTML could cut a tag)
      form.append('parse_mode', 'HTML');
      form.append('photo', new Blob([photo], { type: mime }), `payment.${mime.split('/')[1] || 'jpg'}`);
      const resp = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: 'POST', body: form });
      if (!resp.ok) console.error(`Telegram sendPhoto error for chat ID ${chatId}:`, await resp.text());
      else delivered = true;
    } catch (err) {
      console.error(`Failed to send Telegram photo to chat ID ${chatId}:`, err);
    }
  }
  return delivered;
}

// Package inclusions live in reminders.js, shared with the reminder routes.
export { PACKAGE_INCLUSIONS, getInclusionsForTelegram } from './reminders.js';
