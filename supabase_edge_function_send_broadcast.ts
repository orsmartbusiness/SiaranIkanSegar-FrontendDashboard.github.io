// ============================================================================
// SUPABASE EDGE FUNCTION: send-broadcast
// Dipanggil setiap menit oleh pg_cron untuk mengirim siaran WhatsApp terjadwal
// dengan personalisasi [Nama], lampiran foto (foto_url), & jeda aman anti-spam.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WA_GATEWAY_URL = Deno.env.get("WA_GATEWAY_URL") || "https://api.fonnte.com/send";
const WA_GATEWAY_TOKEN = Deno.env.get("WA_GATEWAY_TOKEN") || "";

// Helper jeda acak (ms) agar nomor WA pedagang aman dari deteksi spam
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const randomDelay = (minMs = 5000, maxMs = 10000) =>
  Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;

Deno.serve(async () => {
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const nowIso = new Date().toISOString();

  // 1. Ambil semua siaran yang sudah jatuh tempo
  const { data: dueBroadcasts, error: fetchErr } = await supabase
    .from("broadcasts")
    .select("*")
    .eq("status", "scheduled")
    .lte("jadwal_kirim", nowIso)
    .limit(5);

  if (fetchErr) {
    return new Response(JSON.stringify({ error: fetchErr.message }), { status: 500 });
  }

  if (!dueBroadcasts || dueBroadcasts.length === 0) {
    return new Response(JSON.stringify({ message: "Tidak ada siaran jatuh tempo." }), { status: 200 });
  }

  const results = [];

  for (const b of dueBroadcasts) {
    // 1b. Ambil Token Fonnte milik pedagang (pemilik siaran) dari tabel user_settings
    //     Jika belum diisi, fallback ke secret global WA_GATEWAY_TOKEN
    const { data: userSetting } = await supabase
      .from("user_settings")
      .select("wa_gateway_token")
      .eq("owner_id", b.owner_id)
      .maybeSingle();

    const activeToken = (userSetting?.wa_gateway_token || WA_GATEWAY_TOKEN || "").trim();
    if (!activeToken) {
      await supabase
        .from("broadcasts")
        .update({
          status: "failed",
          error_log: "Token WA Fonnte belum diatur di menu Pengaturan WA.",
        })
        .eq("id", b.id);
      results.push({
        broadcast_id: b.id,
        status: "failed",
        sent_count: 0,
        errors: ["Token WA Fonnte belum diatur."],
      });
      continue;
    }

    // 2. Ambil daftar reseller aktif sesuai segmen
    let query = supabase
      .from("resellers")
      .select("nama, no_wa")
      .eq("owner_id", b.owner_id)
      .eq("is_active", true);

    if (b.target_kategori !== "Semua") {
      query = query.eq("kategori", b.target_kategori);
    }

    const { data: resellers, error: resErr } = await query;

    if (resErr || !resellers || resellers.length === 0) {
      await supabase
        .from("broadcasts")
        .update({ status: "failed", error_log: "Tidak ada reseller aktif pada segmen ini." })
        .eq("id", b.id);
      continue;
    }

    let sentCount = 0;
    const errorReasons: string[] = [];

    // 3. Kirim pesan satu per satu dengan personalisasi nama & jeda acak
    for (const r of resellers) {
      const personalizedMessage = b.isi_pesan.replaceAll("[Nama]", r.nama);
      const payload: Record<string, string> = {
        target: r.no_wa,
        message: personalizedMessage,
      };
      // Jika pedagang melampirkan foto hasil tangkapan, kirim sebagai gambar + caption
      if (b.foto_url) {
        payload.url = b.foto_url;
      }

      try {
        const resp = await fetch(WA_GATEWAY_URL, {
          method: "POST",
          headers: {
            "Authorization": activeToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });

        const respJson = await resp.json().catch(() => null);
        console.log(`Respons Fonnte untuk ${r.no_wa}:`, respJson);

        // Fonnte mengembalikan HTTP 200 meski gagal; pastikan respJson.status === true
        if (resp.ok && (!respJson || respJson.status !== false)) {
          sentCount++;
        } else {
          const reason = respJson?.reason || respJson?.detail || `HTTP ${resp.status}`;
          errorReasons.push(`${r.no_wa}: ${reason}`);
        }
      } catch (err) {
        console.error(`Gagal kirim ke ${r.no_wa}:`, err);
        errorReasons.push(`${r.no_wa}: ${String(err)}`);
      }

      // Jeda aman antar pengiriman (5–10 detik)
      await sleep(randomDelay(5000, 10000));
    }

    // 4. Perbarui status siaran
    const finalStatus = sentCount > 0 ? "sent" : "failed";
    await supabase
      .from("broadcasts")
      .update({
        status: finalStatus,
        sent_count: sentCount,
        error_log: errorReasons.length > 0 ? errorReasons.join(" | ") : null,
      })
      .eq("id", b.id);

    results.push({
      broadcast_id: b.id,
      status: finalStatus,
      sent_count: sentCount,
      errors: errorReasons,
    });
  }

  return new Response(JSON.stringify({ processed: results }), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
});
