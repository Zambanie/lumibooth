# Atelier Booth — Event & Wedding Desktop Photobooth (Windows)

Aplikasi photobooth desktop Windows untuk acara pernikahan, resepsi, dan event profesional — siap dipasang (*install*) di komputer mana saja dan mendukung **QR Code Publik** agar tamu dapat langsung mengunduh foto dari jaringan seluler (`4G/5G`) tanpa harus terhubung ke Wi-Fi lokal.

## Instalasi & Menjalankan
- **Installer Windows (NSIS Setup)**: Jalankan `dist/AtelierBooth-Setup-1.0.0.exe` untuk memasang aplikasi ke PC/laptop mana saja (lengkap dengan shortcut Desktop & Start Menu).
- **Versi Portable**: Jalankan `dist/AtelierBooth-Portable-1.0.0.exe` langsung tanpa instalasi (bisa dibawa di flashdisk).
- **Mode Pengembangan**: Jalankan `Start-LumiBooth.bat` atau `npm.cmd start`.
- **Build Ulang Installer**:
  ```cmd
  npm.cmd run build:win
  ```

## Alur Penggunaan (Kiosk)
1. **Layar Idle**: Tamu menyentuh layar untuk memulai sesi. Tekan dan tahan pojok kiri atas selama ~2 detik (atau `Ctrl + Shift + S`) untuk membuka **Pengaturan Admin** (dapat dikunci dengan PIN).
2. **Pilih Format & Bingkai**: Format `1 Foto`, `2 Foto`, `4 Strip (2×6)`, `4 Grid (4×6)`, dan `6 Grid (4×6)` + upload custom frame PNG transparan.
3. **Kamera Full-Bleed**: Mendukung Webcam, HDMI Capture Card, dan **DSLR Hot Folder Tether** (EOS Utility / digiCamControl / Imaging Edge), dilengkapi panduan pose, **Session Timer**, dan **Ulangi (Retake)** per jepretan.
4. **Sentuhan Akhir**: Drag & drop untuk **menukar posisi foto**, geser untuk atur crop, pilih tone warna & stiker, serta opsi **Live Photo (Strip Bergerak)** dan **Animasi GIF (Slideshow Pose)**.
5. **Hasil Akhir 3-Kolom**: Cetak ke printer (4R, 2×6, Thermal 58/80mm, A4 + Silent Print), scan **QR Code Publik**, atau kirim link via **WhatsApp Numpad**.

## QR Code Publik (Non-Lokal)
- Aplikasi menyertakan **Cloudflare Tunnel** (`bin/cloudflared.exe`) secara otomatis. Selama laptop terhubung ke internet, link QR Code otomatis menggunakan URL publik `https://....trycloudflare.com/share/...` yang bisa langsung discan tamu dari HP menggunakan paket data (`4G/5G`).
- Anda juga dapat mengisi **Cloudflare Tunnel Token** + **Domain Publik Custom** di menu **Pengaturan** jika ingin memakai domain milik sendiri.
- Jika venue acara tidak memiliki koneksi internet sama sekali, sistem otomatis beralih ke mode **Wi-Fi Lokal**.
