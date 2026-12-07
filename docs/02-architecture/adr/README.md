# ADR index

| ADR | Judul | Status |
|---|---|---|
| 001 | Modular monolith | ACCEPTED |
| 002 | ViewDataEnvelope<T> | ACCEPTED — `packages/contracts/src/envelope.ts` |
| 003 | Rumus bisnis hanya di backend | ACCEPTED — `apps/api/src/modules/metrics/formulas.ts` |
| 004 | Optimistic concurrency 409 | ACCEPTED — Settings, Master Data, User, Role |
| 005 | Token 3 lapis | ACCEPTED — `packages/ui-tokens/tokens.css` |
| 006 | Need Part placeholder | ACCEPTED |
| 007–010 | React + TS strict + Vite, React Router, Radix behaviour-only, TanStack Query | ACCEPTED |
| 011 | Zod contracts bersama | ACCEPTED |
| 012 | Vitest, Testing Library, MSW, Supertest, Playwright | ACCEPTED |
| 013 | Node + Express + TS strict | ACCEPTED |
| 014 | PostgreSQL app DB (batasan 9.5) | ACCEPTED |
| 015 | Data access: node-postgres (Kysely tidak dipakai) | ACCEPTED (baseline) |
| 016 | appDb dan conmasDb terpisah | ACCEPTED |
| 017 | Session cookie server-side | ACCEPTED |
| 018 | RBAC dinamis deny-by-default | ACCEPTED |
| 019 | Pairing kiosk | ACCEPTED |
| 020 | Audit append-only (runtime role: INSERT/SELECT) | ACCEPTED |
| 021 | Adapter ConMas anti-corruption | ACCEPTED |
| 022 | OpenAPI | DEFERRED |
| 023 | Pino + request ID + health | ACCEPTED |
| 024 | npm workspaces | ACCEPTED |
| 025 | Deploy: IIS + ARR + URL Rewrite, Node via NSSM | PROPOSED |
| 026 | Mockup v1.10 baseline | ACCEPTED |
| 027 | Styling: CSS custom properties, tanpa Tailwind | ACCEPTED — catatan: CSS komponen di-derive otomatis dari mockup (keputusan owner tertunda) |
| 028 | Machine Detail di Shadow DOM | PROPOSED |
| 029 | TypeScript dipin 5.9.3 (peer typescript-eslint `<6.1.0`) | PROPOSED |

## Catatan ADR-018 — batas role (diperketat)

Aturan yang ditegakkan server (bukan hanya UI):

1. **Prasyarat permission** (`PERMISSION_REQUIRES` di `packages/contracts/src/permissions.ts`): Export X butuh Lihat X; Edit Master Data / Edit Stop categories butuh Lihat Master Data; Edit Settings butuh Lihat Settings; Kelola role butuh Kelola user; Kelola kiosk butuh Lihat Machine Detail. Role yang melanggar ditolak saat disimpan (400), dan saat request `effectivePermissions` membuang permission yang prasyaratnya tidak ada (baris role yang diubah langsung di DB tidak memberi akses lebih).
2. **Scrap tanpa Lihat Sales** tidak membawa angka turunan Sales: Sales (Rp), Harga/PCS, dan Scrap ratio dihapus dari payload (`redactSalesFromScrap`), karena scrap value ÷ ratio mengembalikan nilai sales.
3. **Mengelola user**: edit, nonaktifkan, dan reset password hanya untuk user yang permission role-nya subset dari permission pelaku (Super admin dikecualikan). Mencegah Admin mengambil alih akun role yang lebih tinggi.
4. **Kolom NG (gram)** di Export Data butuh Lihat Scrap. **Capture quality snapshot** butuh Edit Master Data.
5. **Export Utilization / Stop Time / Sales** adalah kontrol UI: CSV dibuat di browser dari data yang sudah boleh dilihat. Pembatas data yang sebenarnya adalah permission Lihat. Hanya export berbasis server (Export Data dan stop-report) yang ditegakkan di API lewat `exportProduction`.

## Catatan ADR-018 — permission notifikasi data

Dua permission mandiri (tanpa prasyarat) mengatur peringatan yang bisa mengganggu:

| Permission | Mengatur | Default |
|---|---|---|
| `notice.freshness.view` | Banner kuning "Data terlambat" | Super admin, Admin, User |
| `notice.dataquality.view` | Blok lipat "Catatan kualitas data" (duplikat, Plan/Actual kosong, kalender, dst.) | Super admin, Admin |

Aturan:
- **Selalu tampil, tidak bisa dimatikan permission**: gagal memuat, sumber tidak tersedia, status belum diketahui, dan kondisi "bukan real-time" (`TOO_OLD`, `PERSISTENT_SNAPSHOT`). Dalam kondisi ini angka disembunyikan atau tidak bisa dipercaya sebagai data hidup.
- Tanpa `notice.freshness.view`, keterlambatan tetap terlihat lewat indikator topbar ("Data terlambat · N menit lalu") dan indikator Machine Detail/kiosk. Yang hilang hanya banner di atas konten.
- **Catatan kualitas data difilter di server** (`scrubNoticesMiddleware`, dipasang di semua route `/v1`), bukan hanya disembunyikan di UI. Kiosk dan pemanggil tanpa permission tidak menerimanya. Notice status/kesegaran tidak pernah dibuang.
- Role sistem disinkronkan ke `DEFAULT_ROLE_PERMISSIONS` oleh `npm run db:migrate`, jadi tidak perlu migrasi SQL.
- Klasifikasi notice (status vs kualitas) ada di satu tempat: `packages/contracts/src/notices.ts`.
