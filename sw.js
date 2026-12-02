const CACHE_NAME = "samraf-davomat-v66";
const ASSETS = ["./", "./index.html", "./manifest.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

const SamRafDavomat = {
  formatLateTime(totalMinutes) {
    if (!totalMinutes || totalMinutes <= 0) return "Kechikmadi";

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours > 0 && minutes > 0) return `${hours} soat ${minutes} daqiqa`;
    if (hours > 0) return `${hours} soat`;
    return `${minutes} daqiqa`;
  },

  calculateDailyShiftPay({ dailyRate, workedFullDay = true, partialRatio = 1, advancePaid = 0 }) {
    const rate = Number(dailyRate) || 0;
    const ratio = workedFullDay ? 1 : Math.max(0, Math.min(1, Number(partialRatio) || 0));
    const grossPay = Math.round(rate * ratio);
    const advance = Number(advancePaid) || 0;
    const netPay = grossPay - advance;

    return { grossPay, advancePaid: advance, netPay };
  },

  handleWorkerAttendanceChoice(workerRecord, choice) {
    if (choice === "decline") {
      return {
        ...workerRecord,
        status: "declined",
        shiftStarted: false,
        startedAt: null,
        note: "Bugun ishga chiqishni rad etdi"
      };
    }

    return {
      ...workerRecord,
      status: "working",
      shiftStarted: true,
      startedAt: new Date().toISOString(),
      note: ""
    };
  },

  async sendTelegramMessage(botToken, chatId, text) {
    if (!botToken || !chatId) {
      throw new Error("Telegram botToken yoki chatId kiritilmagan");
    }

    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML"
      })
    });

    const data = await response.json();
    if (!data.ok) {
      throw new Error(data.description || "Telegram xabar yuborishda xatolik");
    }

    return data.result;
  }
};
