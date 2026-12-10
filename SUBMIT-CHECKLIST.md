# Sanad — checklist submit Relate (deadline Sabtu 12 Des 2026, 09:00 WIB)

Deadline resmi: Jumat 11 Des 2026 18:00 PST = **Sabtu 12 Des 09:00 WIB**.
Target kita: submit Jumat malam, bukan Sabtu pagi.

## Hari ini (Kamis 10 Des) — 3 langkah atas nama Jon, total ±20 menit

1. **Buat repo publik** di github.com/omkz dengan nama `sanad`.
   - Push isi folder `workspace/hackathon-next/sanad/`
     (folder `node_modules/`, `dist/`, `.cache/` jangan ikut —
     `.gitignore` sudah menutup ketiganya).
   - Store Relate sudah sinkron (10 Des pagi): `data/sanad.rl`,
     `public/data/sanad.rl`, dan hasil build identik (229 hadits /
     524 perawi / 432 rantai); skrip data sekarang menyalin store ke
     `public/` otomatis supaya tidak basi lagi.
   - Di repo: About (ikon gear) → Topics → ketik `relate` Enter, lalu
     `relate-neo4j-hackathon` Enter → Save. Topic `relate` itu **wajib**,
     tanpa itu entry bisa dianggap tidak lengkap.
   - Settings → Pages → Source: **GitHub Actions**. Workflow
     `.github/workflows/pages.yml` sudah siap; push ke `main` langsung
     menjalankan tes + build + deploy.
   - Sesudah deploy hijau, buka `https://omkz.github.io/sanad/`
     tanpa login: halaman harus memuat, strip data tampil, Bukhari 1 bisa dicek.
2. **Daftar hackathon di Devpost**: buka relate.devpost.com → Join /
   Register. (Akun Devpost yang sama dengan Bellfall.)
3. **Kirim link repo + link Pages ke Muse** buat verifikasi publik
   (topic terpasang, store `data/sanad.rl` ada di repo, demo jalan).

## Besok (Jumat 11 Des)

4. **Video demo 1–2 menit** (naskah di bawah). Rekam layar saja cukup.
   Upload publik (YouTube tidak terdaftar/unlisted tidak bisa — harus bisa
   dibuka juri tanpa login; pakai Public).
   - **Cadangan sudah jadi** (10 Des pagi): video 86 detik berteks penjelasan
     di `workspace/hackathon-next/sanad-video/sanad-demo-backup.mp4`,
     direkam dari aplikasi aslinya (tempel forward → Bukhari 1 utuh → panel
     verdict ulama → contoh palsu → Muslim 9 putus → common link). Pakai ini
     kalau rekaman bersuara belum sempat; rekaman suaramu tetap pilihan utama.
5. **Submit di Devpost** pakai teks di `DEVPOST-DRAFT.md` (sudah ditulis
   ulang dengan pembeda lawan kompetitor). Isi:
   - Try it out: link repo + link demo Pages.
   - Video: link YouTube.
   - Screenshot: dua file di `screenshots/`.
   - Built with: Relate by Neo4j, TypeScript, React, Vite, MCP.
6. Cek terakhir sebelum klik Submit: repo publik + topic `relate` masih
   terpasang (wajib tetap sampai pengumuman pemenang 17 Des).

## Naskah video 90 detik (rekam layar, bicara santai)

- **0:00–0:15** — Halaman utama, tempel teks forward contoh ke kotak
  paste. "This is Sanad. Someone forwards you a hadith — paste
  it here, and it finds the hadith so you can check its chain."
- **0:15–0:40** — Buka Sahih al-Bukhari 1, tekan Check. "Chain intact.
  The weakest narrator is still graded trustworthy — and here are the
  classical critics' own words about him." (Klik naratornya, tunjukkan
  panel verdict.)
- **0:40–1:00** — Buka contoh fabricated. "This one is fabricated. Three
  narrators in its chain were graded weak by the critics — named, with
  sources."
- **1:00–1:15** — Buka Sahih Muslim 9. "Even in a sahih book, this
  route's chain is marked broken in the source data. The app shows it
  instead of hiding it."
- **1:15–1:30** — Compare Bukhari 1 dengan narasi saudaranya, tunjukkan
  common link menyala. "Compare two routes and the common link lights
  up. The graph runs on Relate, in your browser. No fatwa from us —
  just the chain and the scholars' verdicts, so you can inspect them."

## Pembeda kita (buat diingat, sudah masuk draft Devpost)

Kompetitor terdekat "ISNAD: Transmission Integrity Engine" membangun
gerbang verifikasi buat AI agent: 34 ribu hadits, visual 3D, 17 tool MCP.
Kita membangun buat **orang yang menerima forward di grup keluarga**:
bahasa sehari-hari (Indonesia/Inggris), verdict ulama klasik ditampilkan
apa adanya per narator, tombol salin ringkasan buat membalas forward,
dan demo yang langsung jalan di browser tanpa instal apa pun. Ide sama,
eksekusi beda — persis kata Jon.
