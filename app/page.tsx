"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { BrandMark, Icon } from "./components/site-brand";
import { RoomGridSkeleton } from "./components/ui-skeleton";

const SANDBOX_ELIGIBLE_BOOKINGS_KEY = "nawasena-sandbox-payment-eligible-bookings";

function rememberSandboxEligibleBooking(bookingId: number): void {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SANDBOX_ELIGIBLE_BOOKINGS_KEY) ?? "[]") as unknown;
    const ids = Array.isArray(saved) ? saved.filter((id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id >= 51) : [];
    window.localStorage.setItem(SANDBOX_ELIGIBLE_BOOKINGS_KEY, JSON.stringify([...new Set([...ids, bookingId])].slice(-1000)));
  } catch {
    // The current checkout still works if storage is blocked; history retry may require a fresh booking.
  }
}

type BrowserDateDefaults = { today: string; tomorrow: string };
let browserDateDefaultsSnapshot: BrowserDateDefaults | null = null;
const subscribeHydration = (onStoreChange: () => void) => {
  if (browserDateDefaultsSnapshot === null) {
    browserDateDefaultsSnapshot = { today: localIsoDate(), tomorrow: localIsoDate(1) };
  }
  onStoreChange();
  return () => {};
};
const getClientHydrationSnapshot = () => browserDateDefaultsSnapshot;
const getServerHydrationSnapshot = (): BrowserDateDefaults | null => null;

type BookingMode = "s0" | "s1" | "s2";
type Room = {
  id: number;
  name: string;
  type: string;
  capacity: number;
  status: string;
};
type Notice = { kind: "success" | "error" | "info"; title: string; message: string } | null;
type AvailabilityResponse = { success: boolean; message?: string; rooms?: Room[] };
type RoomPresentation = {
  price: number;
  area: string;
  bed: string;
  description: string;
  features: string[];
  photoClass: string;
};

const roomPresentation: Record<string, RoomPresentation> = {
  Standard: {
    price: 650_000,
    area: "24 m²",
    bed: "Ranjang ukuran queen",
    description: "Kamar 24 m² dengan ranjang ukuran queen untuk perjalanan singkat di Surabaya.",
    features: ["Wi-Fi", "AC", "Televisi"],
    photoClass: "photo-standard",
  },
  Deluxe: {
    price: 850_000,
    area: "30 m²",
    bed: "Ranjang ukuran king",
    description: "Kamar 30 m² dengan area duduk terpisah untuk perjalanan kerja atau kunjungan keluarga.",
    features: ["Wi-Fi", "Area duduk", "Televisi"],
    photoClass: "photo-deluxe",
  },
  Suite: {
    price: 1_450_000,
    area: "42 m²",
    bed: "Ranjang ukuran king",
    description: "Suite 42 m² dengan area tidur terpisah dari area duduk.",
    features: ["Area duduk", "Wi-Fi", "Lemari pendingin mini"],
    photoClass: "photo-suite",
  },
  Family: {
    price: 1_250_000,
    area: "38 m²",
    bed: "2 ranjang ukuran queen",
    description: "Kamar 38 m² dengan dua ranjang ukuran queen untuk perjalanan bersama keluarga.",
    features: ["Wi-Fi", "Televisi", "Lemari pakaian"],
    photoClass: "photo-family",
  },
  Executive: {
    price: 1_650_000,
    area: "40 m²",
    bed: "Ranjang ukuran king",
    description: "Kamar 40 m² dengan meja kerja dan perlengkapan kopi serta teh.",
    features: ["Meja kerja", "Wi-Fi", "Kopi dan teh"],
    photoClass: "photo-executive",
  },
};

const modeDescriptions: Record<BookingMode, string> = {
  s0: "Mode kontrol: mencatat pemesanan tanpa memeriksa benturan tanggal.",
  s1: "Pemeriksaan dilakukan sebelum penyimpanan tanpa penguncian transaksi. Kondisi balapan masih dapat terjadi.",
  s2: "Penguncian transaksi: mengunci data kamar, memeriksa benturan tanggal, lalu menyimpan atau membatalkan transaksi.",
};

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(amount);
}

function localIsoDate(offsetDays = 0): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nextDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day, 12);
  date.setDate(date.getDate() + 1);
  const nextYear = date.getFullYear();
  const nextMonth = String(date.getMonth() + 1).padStart(2, "0");
  const nextDay = String(date.getDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

function nightCount(checkIn: string, checkOut: string): number {
  if (!checkIn || !checkOut || checkOut <= checkIn) return 0;
  const start = new Date(`${checkIn}T00:00:00.000Z`).getTime();
  const end = new Date(`${checkOut}T00:00:00.000Z`).getTime();
  return Math.max(0, Math.round((end - start) / 86_400_000));
}

function formatDate(value: string): string {
  if (!value) return "Pilih tanggal";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function RoomCard({
  room,
  hasSearched,
  onChoose,
  guestCount,
}: {
  room: Room;
  hasSearched: boolean;
  onChoose: (room: Room) => void;
  guestCount: number;
}) {
  const presentation = roomPresentation[room.type] ?? roomPresentation.Standard;
  const fitsGuests = room.capacity >= guestCount;

  return (
    <article className="room-card">
      <div className={`room-photo ${presentation.photoClass}`} role="img" aria-label={`Ilustrasi kamar ${room.type}`}>
      </div>
      <div className="room-card-content">
        <div className="room-title-row">
          <div>
            <p className="room-kicker">{room.name} <span aria-hidden="true">·</span> {presentation.area}</p>
            <h3>{room.type}</h3>
          </div>
          <div className="room-price">
            <strong>{formatCurrency(presentation.price)}</strong>
            <span>/ malam</span>
          </div>
        </div>
        <p className="room-summary">{presentation.description}</p>
        <div className="room-specs" aria-label="Detail kamar">
          <span><Icon name="bed" size={15} />{presentation.bed}</span>
          <span><Icon name="users" size={15} />Maks. {room.capacity} tamu</span>
        </div>
        <div className="room-features">
          {presentation.features.map((feature) => <span key={feature}>{feature}</span>)}
        </div>
        <div className="room-card-footer">
          <span className={`availability-label ${hasSearched ? "availability-confirmed" : ""}`}>
            <span className="availability-dot" />
            {hasSearched ? (fitsGuests ? "Tersedia pada tanggal pilihan" : "Kapasitas tidak mencukupi") : "Cek tanggal untuk ketersediaan"}
          </span>
          <button
            className="room-cta"
            type="button"
            onClick={() => onChoose(room)}
            disabled={hasSearched && !fitsGuests}
          >
            {hasSearched ? "Pilih kamar" : "Cek tanggal"}<Icon name="arrow" size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

export default function Home() {
  // Browser-local date defaults are supplied by a hydration-aware external store,
  // so server and hydration output stay identical without state setters in effects.
  const browserDateDefaults = useSyncExternalStore(subscribeHydration, getClientHydrationSnapshot, getServerHydrationSnapshot);
  const todayDate = browserDateDefaults?.today ?? "";
  const tomorrowDate = browserDateDefaults?.tomorrow ?? "";
  const [checkInOverride, setCheckInOverride] = useState<string | null>(null);
  const [checkOutOverride, setCheckOutOverride] = useState<string | null>(null);
  const checkIn = checkInOverride ?? tomorrowDate;
  const checkOut = checkOutOverride ?? (tomorrowDate ? nextDate(tomorrowDate) : "");
  const [guestCount, setGuestCount] = useState(2);
  const [mode, setMode] = useState<BookingMode>("s2");
  const [allRooms, setAllRooms] = useState<Room[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [availableRooms, setAvailableRooms] = useState<Room[]>([]);
  const [searched, setSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [bookingRoomId, setBookingRoomId] = useState<number | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [roomLoadError, setRoomLoadError] = useState(false);
  const searchSequenceRef = useRef(0);
  const bookingSectionRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const modalCloseRef = useRef<HTMLButtonElement | null>(null);
  const bookingBusyRef = useRef(false);
  const nights = nightCount(checkIn, checkOut);
  const busy = searching || bookingRoomId !== null;
  const visibleRooms = useMemo(() => {
    const source = searched ? availableRooms : allRooms;
    return source.filter((room) => room.capacity >= guestCount);
  }, [allRooms, availableRooms, guestCount, searched]);

  useEffect(() => {
    if (!selectedRoom) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => modalCloseRef.current?.focus());

    function keepFocusInside(event: KeyboardEvent) {
      if (event.key === "Escape" && !bookingBusyRef.current) {
        setSelectedRoom(null);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", keepFocusInside);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", keepFocusInside);
      previouslyFocused?.focus();
    };
  }, [selectedRoom]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/rooms", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (!response.ok || !result.success || !Array.isArray(result.rooms)) {
          throw new Error("Daftar kamar tidak tersedia.");
        }
        setAllRooms(result.rooms as Room[]);
        setRoomLoadError(false);
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return;
        setRoomLoadError(true);
      })
      .finally(() => { if (!controller.signal.aborted) setRoomsLoading(false); });

    return () => {
      controller.abort();
      searchSequenceRef.current += 1;
    };
  }, []);

  function resetSearch() {
    searchSequenceRef.current += 1;
    setSearching(false);
    setAvailableRooms([]);
    setSearched(false);
    setNotice(null);
  }

  async function searchRooms(event?: FormEvent<HTMLFormElement>, showNotice = true) {
    event?.preventDefault();
    if (!checkIn || !checkOut || checkOut <= checkIn) {
      setNotice({ kind: "error", title: "Periksa tanggal menginap", message: "Tanggal check-out harus setelah tanggal check-in." });
      setAvailableRooms([]);
      setSearched(false);
      return;
    }

    const searchId = ++searchSequenceRef.current;
    const requestedCheckIn = checkIn;
    const requestedCheckOut = checkOut;
    setSearching(true);
    setAvailableRooms([]);
    setSearched(false);
    if (showNotice) setNotice(null);

    try {
      const response = await fetch(
        `/api/availability?check_in=${encodeURIComponent(requestedCheckIn)}&check_out=${encodeURIComponent(requestedCheckOut)}`,
        { cache: "no-store" },
      );
      const result = (await readApiResponse(response)) as AvailabilityResponse;
      if (!response.ok || !result.success) throw new Error(result.message || "Gagal memeriksa ketersediaan kamar.");
      if (searchId !== searchSequenceRef.current) return;

      const returnedRooms = Array.isArray(result.rooms) ? result.rooms : [];
      setAvailableRooms(returnedRooms);
      setSearched(true);
      const matchingRooms = returnedRooms.filter((room) => room.capacity >= guestCount).length;
      if (showNotice) {
        setNotice({
          kind: "info",
          title: matchingRooms ? `${matchingRooms} pilihan kamar untukmu` : "Belum ada kamar yang cocok",
          message: matchingRooms
            ? `${formatDate(requestedCheckIn)} – ${formatDate(requestedCheckOut)} · ${nights} malam · ${guestCount} tamu.`
            : "Coba ubah tanggal atau kurangi jumlah tamu agar sesuai kapasitas kamar.",
        });
      }
    } catch (error) {
      if (searchId !== searchSequenceRef.current) return;
      setAvailableRooms([]);
      setSearched(false);
      const message = error instanceof Error ? error.message : "Terjadi kesalahan saat mencari kamar.";
      if (showNotice) setNotice({ kind: "error", title: "Pencarian belum berhasil", message });
      else setNotice({ kind: "error", title: "Ketersediaan belum diperbarui", message });
    } finally {
      if (searchId === searchSequenceRef.current) setSearching(false);
    }
  }

  function chooseRoom(room: Room) {
    if (!searched) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      bookingSectionRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      document.getElementById("check-in")?.focus({ preventScroll: true });
      return;
    }
    if (room.capacity < guestCount) return;
    setSelectedRoom(room);
    setNotice(null);
  }

  async function bookRoom() {
    if (!selectedRoom || busy || !checkIn || !checkOut || checkOut <= checkIn) return;
    const roomId = selectedRoom.id;
    bookingBusyRef.current = true;
    setBookingRoomId(roomId);
    setNotice(null);

    try {
      const response = await fetch(`/api/booking?mode=${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ room_id: roomId, check_in: checkIn, check_out: checkOut, user_id: 1 }),
      });
      const result = await readApiResponse(response);
      if (response.status === 201 && result.success) {
        const bookingId = Number(result.booking_id);
        if (mode === "s2" && Number.isSafeInteger(bookingId) && bookingId >= 51) rememberSandboxEligibleBooking(bookingId);
        setSelectedRoom(null);
        if (mode !== "s2") {
          await searchRooms(undefined, false);
          setNotice({
            kind: "info",
            title: `Reservasi eksperimen #${bookingId} tercatat`,
            message: `Mode ${mode.toUpperCase()} tetap berjalan untuk kebutuhan penelitian. Checkout pembayaran hanya dibuka pada mode S2 agar data pembanding tidak dibayar secara tidak sengaja.`,
          });
          return;
        }
        // Payment has its own Nawasena-branded page; never open the Snap modal over the booking form.
        window.location.assign(`/pembayaran?booking_id=${bookingId}`);
      } else if (response.status === 409) {
        setSelectedRoom(null);
        setNotice({
          kind: "error",
          title: "Kamar baru saja berubah status",
          message: "Ada pemesanan lain untuk rentang ini. Ketersediaan akan diperbarui; pilih kamar yang masih tersedia.",
        });
        await searchRooms(undefined, false);
      } else {
        setNotice({
          kind: "error",
          title: "Reservasi belum berhasil",
          message: result.message || "Periksa kembali data pemesanan lalu coba lagi.",
        });
      }
    } catch {
      setNotice({ kind: "error", title: "Koneksi belum tersedia", message: "Server tidak dapat dihubungi. Periksa aplikasi lalu coba lagi." });
    } finally {
      bookingBusyRef.current = false;
      setBookingRoomId(null);
    }
  }

  return (
    <main id="top" className="site-shell">
      <div className="demo-banner" role="note">
        <strong>Prototipe skripsi.</strong> Pembayaran menggunakan Midtrans Sandbox; transaksi uji tidak menimbulkan tagihan nyata.
      </div>
      <header className="site-header">
        <div className="page-container header-inner">
          <a className="brand" href="#top" aria-label="Nawasena Stay, beranda">
            <BrandMark />
            <span className="brand-copy"><strong>nawasena</strong><small>PENGINAPAN · SURABAYA</small></span>
          </a>
          <nav className="main-nav" aria-label="Navigasi utama">
            <a href="#rooms">Kamar</a>
            <a href="#facilities">Fasilitas</a>
            <a href="#story">Tentang kami</a>
          </nav>
          <Link className="header-history" href="/reservasi">Reservasi saya</Link>
          <Link className="header-admin-link" href="/login">Admin</Link>
          <a className="header-cta" href="#booking">Cari kamar <Icon name="arrow" size={16} /></a>
        </div>
        <nav className="mobile-main-nav page-container" aria-label="Navigasi utama versi mobile">
          <a href="#rooms">Kamar</a>
          <a href="#facilities">Fasilitas</a>
          <a href="#story">Tentang</a>
          <Link href="/reservasi">Reservasi saya</Link>
          <Link href="/login">Admin</Link>
        </nav>
      </header>

      <section className="hero page-container" aria-labelledby="hero-heading">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-line" />SURABAYA · JAWA TIMUR</p>
          <h1 id="hero-heading">Agenda Surabaya dimulai dari tanggal menginap.</h1>
          <p className="hero-description">Bandingkan kapasitas dan fasilitas tiap kamar, lalu tinjau ringkasan pesanan sebelum reservasi dicatat. Check-in pukul 14.00 WIB; check-out pukul 12.00 WIB.</p>
          <div className="hero-actions">
            <a className="button button-primary" href="#booking">Cari kamar <Icon name="arrow" size={17} /></a>
            <span className="hero-note"><Icon name="clock" size={17} /> Check-in 14.00 · Check-out 12.00 WIB</span>
          </div>

        </div>
        <div className="hero-art" role="img" aria-label="Ilustrasi suasana hotel yang tenang dengan interior hangat">
          <div className="hero-art-shade" />
          <div className="hero-photo-caption"><span className="caption-kicker">NAWASENA STAY · JAWA TIMUR</span><strong>Pola tegel, warna senja.</strong><span className="hero-art-location">Terinspirasi pola tegel di Jawa Timur</span></div>
        </div>
      </section>

      <section id="booking" ref={bookingSectionRef} className="booking-wrap page-container" aria-labelledby="booking-heading">
        <div className="booking-panel">
          <div className="booking-panel-heading">
            <div>
              <p className="section-kicker">ATUR PERJALANAN</p>
              <h2 id="booking-heading">Rencanakan menginap</h2>
            </div>
            <div className="booking-progress" role="group" aria-label="Alur pemesanan"><span className="is-current">Cari</span><i aria-hidden="true" /><span>Pilih</span><i aria-hidden="true" /><span>Konfirmasi</span></div>
          </div>
          <form className="booking-form" onSubmit={(event) => void searchRooms(event)}>
            <div className="search-destination">
              <span className="field-icon"><Icon name="pin" size={19} /></span>
              <label htmlFor="destination">Destinasi</label>
              <strong id="destination">Nawasena Stay</strong>
              <small>Surabaya · Jawa Timur</small>
            </div>
            <div className="booking-field">
              <label htmlFor="check-in">Check-in</label>
              <span className="input-icon"><Icon name="calendar" size={17} /></span>
              <input
                id="check-in"
                type="date"
                value={checkIn}
                min={todayDate || undefined}
                onChange={(event) => {
                  const value = event.target.value;
                  resetSearch();
                  setCheckInOverride(value);
                  if (checkOut && value && checkOut <= value) setCheckOutOverride(nextDate(value));
                }}
                required
                disabled={busy}
              />
            </div>
            <div className="booking-field">
              <label htmlFor="check-out">Check-out</label>
              <span className="input-icon"><Icon name="calendar" size={17} /></span>
              <input
                id="check-out"
                type="date"
                value={checkOut}
                min={checkIn ? nextDate(checkIn) : (tomorrowDate || undefined)}
                onChange={(event) => { resetSearch(); setCheckOutOverride(event.target.value); }}
                required
                disabled={busy}
              />
            </div>
            <div className="booking-field guest-field">
              <label htmlFor="guest-count">Tamu</label>
              <span className="input-icon"><Icon name="users" size={17} /></span>
              <select
                id="guest-count"
                value={guestCount}
                onChange={(event) => { resetSearch(); setGuestCount(Number(event.target.value)); }}
                disabled={busy}
              >
                <option value={1}>1 tamu</option>
                <option value={2}>2 tamu</option>
                <option value={3}>3 tamu</option>
                <option value={4}>Maksimal 4 tamu</option>
              </select>
            </div>
            <button className="button button-primary booking-submit" type="submit" disabled={busy || !checkIn || !checkOut} aria-busy={searching}>
              {searching ? <><span className="button-spinner" /> Mencari</> : <>Cari kamar <Icon name="arrow" size={17} /></>}
            </button>
          </form>
          {notice && (
            <div className={`notice notice-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"} aria-live="polite">
              <span className="notice-symbol"><Icon name={notice.kind === "success" ? "check" : notice.kind === "error" ? "close" : "calendar"} size={18} /></span>
              <span><strong>{notice.title}</strong><small>{notice.message}</small></span>
              <button className="notice-dismiss" type="button" aria-label="Tutup pemberitahuan" onClick={() => setNotice(null)}><Icon name="close" size={16} /></button>
            </div>
          )}
        </div>
      </section>

      <section className="rooms-section page-container" id="rooms" aria-labelledby="rooms-heading" aria-busy={roomsLoading || searching}>
        <div className="section-heading rooms-section-heading">
          <div>
            <p className="section-kicker">PILIHAN KAMAR</p>
            <h2 id="rooms-heading">{searched ? "Kamar tersedia untuk tanggal pilihanmu" : "Bandingkan kamar berdasarkan kebutuhan"}</h2>
            <p className="section-intro">
              {searched
                ? `${visibleRooms.length} tipe kamar cocok untuk ${guestCount} tamu · ${nights} malam.`
                : "Lihat kapasitas, ukuran, dan fasilitas tiap tipe sebelum melanjutkan."}
            </p>
          </div>
          <a className="text-link" href="#booking">{searched ? "Ubah pencarian" : "Cek semua ketersediaan"}<Icon name="arrow" size={16} /></a>
        </div>

        {roomsLoading || searching ? (
          <div className="room-search-loading" aria-busy="true"><RoomGridSkeleton count={3} label={roomsLoading ? "Memuat daftar kamar" : "Memeriksa ketersediaan kamar"} /></div>
        ) : roomLoadError && allRooms.length === 0 ? (
          <div className="room-state" role="alert"><strong>Daftar kamar belum dapat dimuat.</strong><span>Pastikan server dan basis data berjalan, lalu muat ulang halaman.</span></div>
        ) : visibleRooms.length === 0 ? (
          <div className="room-state"><strong>{searched ? "Belum ada kamar yang sesuai." : "Belum ada data kamar."}</strong><span>{searched ? "Coba tanggal lain atau ubah jumlah tamu." : "Daftar kamar akan muncul setelah data berhasil dimuat."}</span><a className="text-link" href="#booking">Ubah pencarian <Icon name="arrow" size={16} /></a></div>
        ) : (
          <div className="room-grid">
            {visibleRooms.map((room) => (
              <RoomCard
                key={room.id}
                room={room}
                hasSearched={searched}
                onChoose={chooseRoom}
                guestCount={guestCount}
              />
            ))}
          </div>
        )}
        
      </section>

      <section id="facilities" className="facilities-section">
        <div className="page-container facilities-inner">
          <div className="facilities-copy">
            <h2>Periksa fasilitas sebelum memilih tipe.</h2>
            <p>Setiap tipe memiliki fasilitas berbeda. Cocokkan rinciannya dengan kebutuhan perjalanan sebelum memilih.</p>
            <a href="#booking" className="button button-outline">Cari kamar <Icon name="arrow" size={17} /></a>
          </div>
          <div className="facility-list">
            <article className="facility-item"><span className="facility-icon"><Icon name="wifi" size={22} /></span><div><h3>Wi-Fi untuk agenda harian</h3><p>Akses internet untuk rapat daring dan kebutuhan pribadi.</p></div></article>
            <article className="facility-item"><span className="facility-icon"><Icon name="coffee" size={22} /></span><div><h3>Kopi dan teh di kamar</h3><p>Tersedia pada tipe kamar tertentu; periksa rincian pilihan.</p></div></article>
            <article className="facility-item"><span className="facility-icon"><Icon name="leaf" size={22} /></span><div><h3>Area kerja praktis</h3><p>Meja kerja tersedia pada tipe Executive.</p></div></article>
          </div>
        </div>
      </section>

      <section id="story" className="story-section page-container">
        <div className="story-topline"><span className="section-kicker">TENTANG NAWASENA</span><span className="story-rule" /></div>
        <div className="story-content">
          <h2>Satu kamar, satu rentang tanggal.</h2>
          <div className="story-detail"><p>Nawasena Stay adalah hotel fiktif untuk penelitian pencegahan pemesanan ganda. Eksperimen membandingkan cara sistem menangani dua permintaan untuk kamar dan tanggal yang sama; hasilnya ditinjau terpisah dari reservasi uji.</p>{process.env.NODE_ENV !== "production" && <a className="text-link" href="#research">Tentang pengujian sistem <Icon name="arrow" size={16} /></a>}</div>
        </div>
        <div className="steps-row">
          <article><span><Icon name="calendar" size={20} /></span><div><h3>Cari tanggal</h3><p>Pilih periode menginap dan jumlah tamu.</p></div></article>
          <article><span><Icon name="bed" size={20} /></span><div><h3>Pilih kamar</h3><p>Bandingkan pilihan sesuai kapasitas dan ketersediaan.</p></div></article>
          <article><span><Icon name="check" size={20} /></span><div><h3>Konfirmasi</h3><p>Tinjau detail sebelum permintaan dicatat oleh sistem.</p></div></article>
        </div>
      </section>

      {process.env.NODE_ENV !== "production" && (
      <section id="research" className="research-section page-container" aria-label="Panel eksperimen skripsi">
        <details className="research-disclosure">
          <summary>
            <span className="research-summary-icon"><Icon name="grid" size={19} /></span>
            <span className="research-summary-copy"><strong>Panel eksperimen skripsi</strong><small>Pengaturan mode untuk membandingkan mekanisme reservasi</small></span>
            <span className="research-mode-current">Mode aktif: {mode.toUpperCase()}</span>
            <span className="research-chevron"><Icon name="arrow" size={17} /></span>
          </summary>
          <div className="research-content">
            <div className="research-explainer"><p className="section-kicker">PENGATURAN PENELITIAN</p><h3>Perbandingan metode pemesanan</h3><p>Mode s0 dan s1 sengaja mempertahankan kelemahan untuk kebutuhan eksperimen. Jangan gunakan mode tersebut pada alur operasional nyata. Untuk penggunaan biasa, pertahankan s2. Dari URL publik/ngrok, mode s0/s1 dan endpoint verifikasi dibatasi secara default; gunakan localhost untuk penelitian. Jangan mengaktifkan opt-in remote pada lingkungan yang dapat diakses pihak lain.</p></div>
            <fieldset className="mode-options">
              <legend>Pilih mode pengujian</legend>
              {(["s0", "s1", "s2"] as BookingMode[]).map((option) => (
                <label className={`mode-option mode-option-${option} ${mode === option ? "mode-option-selected" : ""}`} key={option}>
                  <input type="radio" name="booking-mode" value={option} checked={mode === option} onChange={() => { setMode(option); setNotice(null); }} />
                  <span className="mode-radio-ui" />
                  <span className="mode-option-copy"><strong>{option.toUpperCase()}</strong><small>{option === "s0" ? "Pembanding tanpa pemeriksaan tanggal" : option === "s1" ? "Pemeriksaan sebelum menyimpan" : "Penguncian transaksi dan validasi tanggal"}</small></span>
                  {mode === option && <span className="mode-current-check"><Icon name="check" size={15} />Aktif</span>}
                </label>
              ))}
            </fieldset>
            <p className={`mode-description mode-description-${mode}`}><Icon name="check" size={17} />{modeDescriptions[mode]}</p>
            <div className="research-links"><span>Rute reset API sebaiknya dinonaktifkan di luar pengujian.</span><div className="research-links-actions"><Link href="/panel-penelitian">Buka panel penelitian <Icon name="arrow" size={15} /></Link><a href="/api/verify" target="_blank" rel="noreferrer">Lihat verifikasi JSON <Icon name="arrow" size={15} /></a></div></div>
          </div>
        </details>
      </section>
      )}

      <footer className="site-footer">
        <div className="page-container footer-main">
          <a className="brand footer-brand" href="#top" aria-label="Kembali ke atas">
            <BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>PENGINAPAN · SURABAYA</small></span>
          </a>
          <p>Identitas Nawasena mengambil pola tegel Jawa Timur dan warna senja.</p>
          <div className="footer-links"><Link href="/reservasi">Reservasi saya</Link><a className="back-top" href="#top">Kembali ke atas ↑</a></div>
        </div>
        <div className="page-container footer-bottom"><span>© 2026 Nawasena Stay · Surabaya, Jawa Timur</span></div>
      </footer>

      {selectedRoom && (
        <div className="modal-layer">
          <section ref={dialogRef} className="booking-modal" role="dialog" aria-modal="true" aria-labelledby="modal-heading" aria-describedby="modal-description" tabIndex={-1}>
            <div className={`modal-photo ${roomPresentation[selectedRoom.type]?.photoClass ?? "photo-standard"}`} role="img" aria-label={`Ilustrasi kamar ${selectedRoom.type}`} />
            <button ref={modalCloseRef} className="modal-close" type="button" aria-label="Tutup konfirmasi" onClick={() => setSelectedRoom(null)} disabled={busy}><Icon name="close" size={19} /></button>
            <div className="modal-content">
              <p className="section-kicker">TINJAU PESANAN</p>
              <h2 id="modal-heading">Konfirmasi pilihanmu</h2>
              <p id="modal-description" className="modal-intro">Pastikan tanggal dan tipe kamar sudah sesuai sebelum melanjutkan.</p>
              <div className="modal-room-name"><div><strong>{selectedRoom.type}</strong><span>{selectedRoom.name} · {roomPresentation[selectedRoom.type]?.area ?? "—"}</span></div><span className="modal-room-price">{formatCurrency(roomPresentation[selectedRoom.type]?.price ?? roomPresentation.Standard.price)}<small>/ malam</small></span></div>
              <div className="modal-details">
                <div><span>Check-in</span><strong>{formatDate(checkIn)}</strong></div>
                <div><span>Check-out</span><strong>{formatDate(checkOut)}</strong></div>
                <div><span>Durasi</span><strong>{nights} malam</strong></div>
                <div><span>Tamu</span><strong>{guestCount} orang</strong></div>
              </div>
              <div className="modal-total"><span>Estimasi biaya menginap</span><strong>{formatCurrency((roomPresentation[selectedRoom.type]?.price ?? roomPresentation.Standard.price) * nights)}</strong></div>
              
              <div className="modal-actions"><button className="button button-quiet" type="button" onClick={() => setSelectedRoom(null)} disabled={busy}>Kembali</button><button className="button button-primary" type="button" onClick={() => void bookRoom()} disabled={busy}>{bookingRoomId === selectedRoom.id ? <><span className="button-spinner" /> Memproses…</> : <> Lanjut ke pembayaran <Icon name="arrow" size={16} /></>}</button></div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
