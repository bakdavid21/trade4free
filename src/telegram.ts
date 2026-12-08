// Alerts pushed to the user's phone through their own Telegram bot. The bot token never leaves this browser
// except in the calls to Telegram itself.
import { store } from './util';

export interface TgCfg { token: string; chat: string; on: boolean }
export const tgCfg = (): TgCfg => ({ token: '', chat: '', on: true, ...store.get<Partial<TgCfg>>('telegram', {}) });
export const tgSave = (c: TgCfg) => store.set('telegram', { token: c.token.trim(), chat: String(c.chat).trim(), on: !!c.on });
export const tgReady = (c = tgCfg()) => !!(c.on && c.token && c.chat);

/** Form-encoded POST: a "simple" request, so the browser sends it without a preflight. */
async function call(token: string, method: string, params: Record<string, string>): Promise<any> {
  if (!/^\d+:[\w-]{20,}$/.test(token.trim())) throw new Error('That does not look like a bot token. It should look like 123456789:AAH…');
  let r: Response;
  try { r = await fetch(`https://api.telegram.org/bot${token.trim()}/${method}`, { method: 'POST', body: new URLSearchParams(params) }); }
  catch { throw new Error('Could not reach Telegram. Check the internet connection.'); }
  const j = await r.json().catch(() => null);
  if (!j || !j.ok) throw new Error(j?.error_code === 401 ? 'Telegram rejected the bot token.' : j?.description || 'Telegram answered with an error.');
  return j.result;
}

/** Sends a message; resolves to null when it went out, or to the reason it did not. */
export async function tgSend(text: string, c = tgCfg()): Promise<string | null> {
  if (!c.token || !c.chat) return 'Telegram is not set up yet.';
  try { await call(c.token, 'sendMessage', { chat_id: String(c.chat).trim(), text }); return null; }
  catch (e: any) { return e?.message || 'Sending failed.'; }
}

/** The chat that most recently wrote to the bot (the user pressing Start in it). */
export async function tgFindChat(token: string): Promise<{ id: string; name: string } | null> {
  const ups: any[] = await call(token, 'getUpdates', { limit: '50', timeout: '0' });
  for (let k = ups.length - 1; k >= 0; k--) {
    const ch = ups[k]?.message?.chat || ups[k]?.channel_post?.chat || ups[k]?.my_chat_member?.chat;
    if (ch?.id != null) return { id: String(ch.id), name: ch.title || [ch.first_name, ch.last_name].filter(Boolean).join(' ') || ch.username || 'chat' };
  }
  return null;
}

export async function tgBotName(token: string): Promise<string> { return (await call(token, 'getMe', {})).username || ''; }
