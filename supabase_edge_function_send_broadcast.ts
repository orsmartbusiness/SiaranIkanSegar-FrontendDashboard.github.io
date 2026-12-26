// ============================================================================
// SUPABASE EDGE FUNCTION: send-broadcast
// Dipanggil setiap menit oleh pg_cron untuk mengirim siaran WhatsApp terjadwal
// dengan personalisasi [Nama] dan jeda aman anti-spam.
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

    // 3. Kirim pesan satu per satu dengan personalisasi nama & jeda acak
    for (const r of resellers) {
      const personalizedMessage = b.isi_pesan.replaceAll("[Nama]", r.nama);

      try {
        const resp = await fetch(WA_GATEWAY_URL, {
          method: "POST",
          headers: {
            "Authorization": WA_GATEWAY_TOKEN,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: r.no_wa,
            message: personalizedMessage,
          }),
        });

        if (resp.ok) sentCount++;
      } catch (err) {
        console.error(`Gagal kirim ke ${r.no_wa}:`, err);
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
        error_log: sentCount === 0 ? "Semua pengiriman ke gateway WA gagal." : null,
      })
      .eq("id", b.id);

    results.push({ broadcast_id: b.id, status: finalStatus, sent_count: sentCount });
  }

  return new Response(JSON.stringify({ processed: results }), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
});