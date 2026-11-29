// Zakazivanje u našem prozoru. U pozadini Cal.com javni API: slobodni termini (GET /v2/slots) i rezervacija
// (POST /v2/bookings), bez ključa. Podaci posetioca idu samo na api.cal.com. Bez JS dugme vodi na cal.com stranicu.
(() => {
  const USER = "lidija-perisic-ps0lhy";
  const EVENT = "google-calendar";
  const TZ = "Europe/Belgrade";
  const PHONE = '<a href="tel:+381653351315">+381&nbsp;65&nbsp;335&nbsp;1315</a>';
  const CAL = `<a href="https://cal.com/${USER}/${EVENT}" target="_blank" rel="noopener">Cal.com stranici</a>`;
  const WD_LONG = ["nedelja", "ponedeljak", "utorak", "sreda", "četvrtak", "petak", "subota"];
  const MON_NOM = ["Januar", "Februar", "Mart", "April", "Maj", "Jun", "Jul", "Avgust", "Septembar", "Oktobar", "Novembar", "Decembar"];
  const MON_GEN = ["januara", "februara", "marta", "aprila", "maja", "juna", "jula", "avgusta", "septembra", "oktobra", "novembra", "decembra"];
  const TITLES = { pick: "Izaberite termin", form: "Vaši podaci", done: "Termin je zakazan", fail: "Termin nije zakazan" };
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const MONTHS_AHEAD = 2; // tekući + još 2 meseca

  const $ = (id) => document.getElementById(id);
  const button = $("zakazi");
  const dialog = $("termin");
  if (!button || !dialog || !dialog.showModal) return; // stari pregledač: ostaje link na cal.com

  const days = $("dani"), times = $("vremena"), timesLabel = $("vremena-naslov"), msg = $("poruka");
  const cal = $("kalendar"), monthLabel = $("mesec"), prev = $("mesec-pre"), next = $("mesec-posle");
  const form = $("podaci"), title = $("termin-naslov"), back = $("termin-nazad");
  const submit = form.querySelector("[type=submit]");
  // months: "YYYY-MM" -> { "YYYY-MM-DD": [start, ...] }, samo dani sa terminima
  let months = {}, loadedAt = 0, request = 0, view = null, day = null, slot = null, sending = false;

  function api(path, init, version) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    return fetch("https://api.cal.com/v2/" + path, {
      ...init,
      signal: ctrl.signal,
      headers: { "cal-api-version": version, ...(init && init.headers) },
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || json.status === "error" || !json.data) throw new Error("Cal.com " + res.status);
        return json.data;
      })
      .finally(() => clearTimeout(timer));
  }

  const ymd = (date) => date.toLocaleDateString("sv-SE", { timeZone: TZ }); // YYYY-MM-DD po Beogradu
  function parts(key) {
    const [y, m, d] = key.split("-").map(Number);
    return { wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), d, m: m - 1 };
  }
  function longDate(key) {
    const p = parts(key);
    return `${WD_LONG[p.wd]}, ${p.d}. ${MON_GEN[p.m]}`;
  }

  function show(step) {
    for (const s of dialog.querySelectorAll("[data-step]")) s.hidden = s.dataset.step !== step;
    title.textContent = TITLES[step];
    back.hidden = step !== "form";
    dialog.dataset.at = step;
    title.focus();
  }

  // Meseci kao "YYYY-MM": poređenje stringova je i hronološko.
  const today = () => ymd(new Date());
  const firstMonth = () => today().slice(0, 7);
  const addMonth = (ym, n) => {
    const [y, m] = ym.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  };
  const lastDay = (ym) => {
    const [y, m] = ym.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  };

  function clearTimes(html) {
    times.innerHTML = timesLabel.textContent = "";
    msg.innerHTML = html;
  }

  const lastMonth = () => addMonth(firstMonth(), MONTHS_AHEAD);

  // Jedan zahtev po mesecu: isti mesec dok se učitava deli isti promise.
  const pending = {};
  function fetchMonth(ym) {
    if (months[ym]) return Promise.resolve();
    if (!pending[ym]) {
      const t = today();
      pending[ym] = api(
        `slots?eventTypeSlug=${EVENT}&username=${USER}&start=${ym === t.slice(0, 7) ? t : ym + "-01"}` +
          `&end=${ym}-${lastDay(ym)}&timeZone=${TZ}`,
        {},
        "2024-09-04"
      )
        .then((data) => {
          // Samo očekivani oblik ide u HTML.
          const clean = {};
          for (const [key, list] of Object.entries(data)) {
            const ok = /^\d{4}-\d\d-\d\d$/.test(key) && Array.isArray(list)
              ? list.filter((s) => s && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/.test(s.start)).map((s) => s.start)
              : [];
            if (ok.length) clean[key] = ok;
          }
          months[ym] = clean;
        })
        .finally(() => delete pending[ym]);
    }
    return pending[ym];
  }
  const prefetch = (ym) => {
    if (ym <= lastMonth()) fetchMonth(ym).catch(() => {}); // greška se prikaže tek kad posetilac otvori taj mesec
  };

  // auto: pri otvaranju, ako u mesecu nema termina, sam prelazi na sledeći.
  async function load(ym, auto) {
    const id = ++request;
    view = ym;
    msg.innerHTML = "";
    if (months[ym]) return showMonth(auto);
    renderGrid(true);
    timesLabel.textContent = "Učitavam slobodne termine…";
    times.innerHTML = '<span class="spinner" aria-hidden="true"></span>';
    cal.setAttribute("aria-busy", "true");
    try {
      await fetchMonth(ym);
      if (id === request) showMonth(auto);
    } catch {
      if (id !== request) return;
      cal.removeAttribute("aria-busy");
      clearTimes(`<p>Termini trenutno ne mogu da se učitaju.</p>
        <button class="button button--quiet" type="button" data-retry>Pokušajte ponovo</button>
        <p class="fallback">Ili zakažite na ${CAL}, ili pozovite ${PHONE}.</p>`);
    }
  }

  function showMonth(auto) {
    cal.removeAttribute("aria-busy");
    renderGrid();
    prefetch(addMonth(view, 1)); // strelica "sledeći" je onda trenutna
    const keys = Object.keys(months[view]).sort();
    if (keys.length) return pickDay(keys.includes(day) ? day : keys[0]);
    const more = view < lastMonth();
    if (auto && more) return load(addMonth(view, 1), true);
    clearTimes(more
      ? `<p>U ovom mesecu nema slobodnih termina. Pogledajte sledeći mesec ili pozovite ${PHONE}.</p>`
      : `<p>Trenutno nema slobodnih termina, pozovite ${PHONE}.</p>`);
  }

  // Mesec od ponedeljka; dani bez termina i prošli dani su samo broj (nisu dugmad).
  // loading: okvir meseca odmah, krug preko njega dok termini ne stignu.
  function renderGrid(loading) {
    const [y, m] = view.split("-").map(Number);
    const free = months[view] || {};
    const t = today();
    let html = "<span></span>".repeat((new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7);
    for (let d = 1; d <= lastDay(view); d++) {
      const key = `${view}-${String(d).padStart(2, "0")}`;
      const cls = key === t ? " is-today" : "";
      html += free[key]
        ? `<button class="day${cls}" type="button" data-day="${key}" aria-pressed="${key === day}" aria-label="${longDate(key)}">${d}</button>`
        : `<span class="day is-off${cls}" aria-hidden="true">${d}</span>`;
    }
    // Uvek 6 nedelja (42 polja): mesec od 5 i od 6 redova iste visine, pa se ništa ispod ne pomera.
    html += "<span></span>".repeat(42 - (html.match(/<(span|button)/g).length));
    days.innerHTML = html + (loading ? '<span class="spinner spinner--over" aria-hidden="true"></span>' : "");
    monthLabel.textContent = `${MON_NOM[m - 1]} ${y}`;
    const focused = document.activeElement;
    prev.disabled = view <= firstMonth();
    next.disabled = view >= lastMonth();
    // Ugašeno dugme gubi fokus (ode na body); vrati ga na drugu strelicu, bez skrolovanja.
    if (focused === prev && prev.disabled) next.focus({ preventScroll: true });
    if (focused === next && next.disabled) prev.focus({ preventScroll: true });
  }

  function pickDay(key) {
    day = key;
    for (const b of days.querySelectorAll("[data-day]")) b.setAttribute("aria-pressed", b.dataset.day === key);
    timesLabel.textContent = "Slobodno: " + longDate(key);
    times.innerHTML = months[view][key]
      .map((start) => `<button class="time num" type="button" data-slot="${start}">${start.slice(11, 16)}</button>`)
      .join("");
  }

  // Poruka greške ispod polja; pri sledećem kucanju nestaje, ponovo se proverava pri slanju.
  function check(name, valid, text) {
    $("e-" + name).textContent = valid ? "" : text;
    for (const el of form.elements[name].length ? form.elements[name] : [form.elements[name]]) {
      el.setAttribute("aria-invalid", !valid);
    }
    return valid;
  }

  button.addEventListener("click", (e) => {
    e.preventDefault();
    if (dialog.dataset.at === "done") form.reset();
    if (dialog.dataset.at !== "form") show("pick");
    dialog.showModal();
    title.focus();
    const stale = Date.now() - loadedAt > 5 * 60e3;
    if (stale) {
      months = {};
      loadedAt = Date.now();
    }
    if (stale || !view) load(firstMonth(), true);
  });

  // Termini tekućeg meseca se učitavaju u pozadini posle prikaza strane, pa se panel otvara već popunjen.
  addEventListener("load", () => {
    (window.requestIdleCallback || ((f) => setTimeout(f, 1000)))(() => {
      loadedAt = Date.now();
      fetchMonth(firstMonth()).then(() => prefetch(addMonth(firstMonth(), 1)), () => {});
    }, { timeout: 2000 });
  });

  // Sveži termini: posle 5 min, posle rezervacije i posle greške pri zakazivanju.
  function reload(ym) {
    months = {};
    loadedAt = Date.now();
    load(ym, true);
  }

  dialog.addEventListener("close", () => button.focus());
  dialog.addEventListener("click", (e) => {
    // Klik na zatamnjenu pozadinu: meta je sam <dialog> (nema sopstveni padding).
    if (e.target === dialog || e.target.closest("[data-close]")) dialog.close();
  });
  $("termin-zatvori").addEventListener("click", () => dialog.close());
  back.addEventListener("click", () => show("pick"));
  $("drugi").addEventListener("click", () => {
    show("pick");
    reload(view);
  });
  prev.addEventListener("click", () => load(addMonth(view, -1)));
  next.addEventListener("click", () => load(addMonth(view, 1)));

  days.addEventListener("click", (e) => {
    const b = e.target.closest("[data-day]");
    if (b) pickDay(b.dataset.day);
  });
  times.addEventListener("click", (e) => {
    const b = e.target.closest("[data-slot]");
    if (!b) return;
    slot = b.dataset.slot;
    $("izabrano").textContent = `${longDate(slot.slice(0, 10))} u ${slot.slice(11, 16)}`;
    show("form");
  });
  msg.addEventListener("click", (e) => {
    if (e.target.closest("[data-retry]")) load(view);
  });

  form.addEventListener("input", (e) => {
    const err = $("e-" + e.target.name);
    if (err && err.textContent) check(e.target.name, true, "");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    const f = form.elements;
    const name = f.ime.value.trim();
    const email = f.mejl.value.trim();
    const mode = f.nacin.value;
    const phone = f.telefon.value.trim();
    const results = [
      check("ime", name.length > 1, "Upišite ime i prezime."),
      check("mejl", EMAIL.test(email), "Upišite ispravan mejl, na primer ime@gmail.com."),
      check("nacin", !!mode, "Izaberite online ili uživo."),
    ];
    if (results.includes(false)) return form.querySelector('[aria-invalid="true"]').focus();

    // Način i telefon idu u napomenu: telefon u slobodnom obliku bi pao na proveri formata u attendee.phoneNumber.
    const notes = [
      "Način: " + (mode === "uzivo" ? "uživo" : "online"),
      phone && "Telefon: " + phone,
      f.napomena.value.trim(),
    ].filter(Boolean).join("\n");

    sending = true;
    submit.disabled = true;
    submit.textContent = "Zakazujem…";
    try {
      await api(
        "bookings",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start: new Date(slot).toISOString(),
            eventTypeSlug: EVENT,
            username: USER,
            attendee: { name, email, timeZone: TZ, language: "sr" },
            bookingFieldsResponses: { notes },
          }),
        },
        "2026-02-25"
      );
      $("zakazano").textContent = $("izabrano").textContent;
      loadedAt = 0; // sledeće otvaranje učitava sveže termine
      show("done");
    } catch (err) {
      // Posle isteka vremena zahtev je možda ipak prošao, zato ne tvrdimo da termin nije zakazan.
      const timedOut = err.name === "AbortError";
      $("greska").textContent = timedOut
        ? "Veza je prekinuta pre potvrde. Ako vam stigne mejl sa potvrdom, termin je zakazan."
        : "Zakazivanje nije uspelo. Termin je možda upravo zauzet.";
      show("fail");
      if (timedOut) title.textContent = "Potvrda nije stigla";
    } finally {
      sending = false;
      submit.disabled = false;
      submit.textContent = "Potvrdi termin";
    }
  });
})();
