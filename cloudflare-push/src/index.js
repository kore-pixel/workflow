import { buildPushPayload } from "@block65/webcrypto-web-push";

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
});

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "";
  if (!allowed || origin !== allowed) return {};
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

async function identifyUser(request) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new Error("Microsoft 로그인이 필요합니다.");
  const response = await fetch("https://graph.microsoft.com/v1.0/me?$select=id", {
    headers: { Authorization: auth }
  });
  if (!response.ok) throw new Error("Microsoft 계정을 확인하지 못했습니다. 다시 로그인해 주세요.");
  const profile = await response.json();
  if (!profile.id) throw new Error("Microsoft 계정 식별자를 확인하지 못했습니다.");
  return profile.id;
}

async function sendDueAlarms(env) {
  const now = Date.now();
  const due = await env.DB.prepare(
    "SELECT user_id, task_id, title, alarm_at FROM alarms WHERE sent_at IS NULL AND alarm_at <= ? ORDER BY alarm_at LIMIT 100"
  ).bind(now).all();

  for (const alarm of (due.results || [])) {
    const rows = await env.DB.prepare(
      "SELECT endpoint, subscription_json FROM subscriptions WHERE user_id = ?"
    ).bind(alarm.user_id).all();
    let accepted = false;
    for (const row of (rows.results || [])) {
      try {
        const subscription = JSON.parse(row.subscription_json);
        const init = await buildPushPayload({
          data: JSON.stringify({
            title: "할 일 시간이 되었어요",
            body: alarm.title,
            tag: `planner-task-${alarm.task_id}`,
            data: { taskId: alarm.task_id }
          }),
          options: { ttl: 86400 }
        }, subscription, {
          subject: env.VAPID_SUBJECT,
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY
        });
        const response = await fetch(subscription.endpoint, init);
        if (response.ok) accepted = true;
        else if (response.status === 404 || response.status === 410) {
          await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(row.endpoint).run();
        }
      } catch (error) {
        // 유효하지 않은 구독은 정리하고, 일시적 전송 오류는 다음 Cron 실행에서 재시도
        if (String(error).includes("404") || String(error).includes("410")) {
          await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(row.endpoint).run();
        }
      }
    }
    if (accepted) {
      await env.DB.prepare("UPDATE alarms SET sent_at = ? WHERE user_id = ? AND task_id = ? AND sent_at IS NULL")
        .bind(now, alarm.user_id, alarm.task_id).run();
    }
  }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      if (!cors["Access-Control-Allow-Origin"]) return new Response("Forbidden", { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }
    if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/config") {
        if (!env.VAPID_PUBLIC_KEY) return json({ error: "VAPID 공개 키가 설정되지 않았습니다." }, 500, cors);
        return json({ vapidPublicKey: env.VAPID_PUBLIC_KEY }, 200, cors);
      }
      if (request.method !== "POST") return json({ error: "지원하지 않는 요청입니다." }, 405, cors);

      const userId = await identifyUser(request);
      const body = await request.json();

      if (url.pathname === "/subscribe") {
        const sub = body;
        if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
          return json({ error: "푸시 구독 정보가 올바르지 않습니다." }, 400, cors);
        }
        await env.DB.prepare(
          "INSERT INTO subscriptions (endpoint, user_id, subscription_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, subscription_json=excluded.subscription_json, created_at=excluded.created_at"
        ).bind(sub.endpoint, userId, JSON.stringify(sub), Date.now()).run();
        return json({ ok: true }, 200, cors);
      }

      if (url.pathname === "/alarms") {
        const taskId = String(body.taskId || "").slice(0, 160);
        if (!taskId) return json({ error: "할 일 식별자가 없습니다." }, 400, cors);
        const enabled = body.enabled === true;
        const alarmAt = Number(body.alarmAt) || 0;
        if (!enabled || alarmAt <= Date.now()) {
          await env.DB.prepare("DELETE FROM alarms WHERE user_id = ? AND task_id = ?").bind(userId, taskId).run();
          return json({ ok: true, removed: true }, 200, cors);
        }
        if (alarmAt > Date.now() + 5 * 365 * 24 * 60 * 60 * 1000) return json({ error: "알림 시각이 너무 멀리 설정되어 있습니다." }, 400, cors);
        const title = String(body.title || "할 일").slice(0, 120);
        await env.DB.prepare(
          "INSERT INTO alarms (user_id, task_id, title, alarm_at, sent_at, created_at) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT(user_id, task_id) DO UPDATE SET title=excluded.title, alarm_at=excluded.alarm_at, sent_at=NULL, created_at=excluded.created_at"
        ).bind(userId, taskId, title, alarmAt, Date.now()).run();
        return json({ ok: true }, 200, cors);
      }
      return json({ error: "요청 경로를 찾을 수 없습니다." }, 404, cors);
    } catch (error) {
      return json({ error: error.message || "서버 내부 오류가 발생했습니다." }, 400, cors);
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sendDueAlarms(env));
  }
};
