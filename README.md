# Ujian Online (GitHub Pages + Supabase)

## Instalasi
1. **Supabase**: buat project di supabase.com.
   - Authentication > Providers > Email: **matikan "Confirm email"**.
   - SQL Editor: jalankan seluruh isi `schema.sql`.
2. **config.js**: isi `SUPABASE_URL` dan anon/public key (Project Settings > API). Jangan pakai service_role key.
3. **GitHub**: buat repository, upload semua file, lalu Settings > Pages > Deploy from branch `main` / root.
4. Buka alamat GitHub Pages, **Daftar** akun Anda, lalu jalankan di SQL Editor:
   `update profiles set role='admin' where nim='NIM_ANDA';`
   Login ulang, Anda masuk sebagai admin.
5. Mahasiswa mendaftar sendiri (NIM + nama + password) atau dibuatkan di Supabase > Authentication > Users (email: `NIM@mhs.pemakamigas.ac.id`).

## Alur
Admin: tab SOAL (bank soal) → UJIAN (durasi 30 menit, pilih soal & peserta, lalu Aktifkan) → HASIL (nilai, log, nilai esai, unduh CSV).

## Fitur
- Timer 30 menit di pojok kanan atas, dihitung dari waktu server.
- Jawaban tersimpan otomatis setiap perubahan; saat waktu habis jawaban dikumpulkan & dinilai otomatis. Jika peserta menutup browser, server mengumpulkan otomatis setelah batas waktu.
- Kunci jawaban tidak pernah dikirim ke browser; tabel soal hanya bisa dibaca admin (RLS).
- Soal dan opsi diacak per peserta. Pindah tab, blur, keluar fullscreen, copy/paste, klik kanan dicatat sebagai indikator risiko.

## Batasan
Web tidak bisa menjamin peserta tidak memakai AI di perangkat lain. Gunakan log sebagai indikator, kombinasikan dengan soal berbasis kasus/angka unik dan verifikasi lisan acak.
