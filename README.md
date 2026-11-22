# Editor Tulang

## Menjalankan aplikasi

Gunakan Node.js 18 atau lebih baru:

```text
npm start
```

Buka `http://127.0.0.1:3000`. Halaman utama adalah editor tulang; viewer BVH mandiri tersedia di `/index.html`.

Halaman [bvh-three.html](./bvh-three.html) menyediakan Mapping BVH dalam rig 3D Three.js. Panel mapping joint BVH dan tulang karakter berada di bagian paling bawah halaman dan dapat dibuka/tutup. Halaman ini memakai hierarchy tulang karakter 2D, preset mapping/preset karakter yang sama, serta playback BVH; hanya tulang karakter yang sudah dipetakan yang terlihat. Preset **Astronot** tersedia pada pilihan bentuk karakter, dengan proporsi tulang dan lengkungan yang sesuai. Rig karakter juga dibentuk sebagai `THREE.Skeleton`; opsi SkeletonHelper menampilkan overlay garis lurus untuk memeriksa hierarchy tanpa menggantikan bentuk lengkungan. Slider lengkungan siku, lutut, dan sambungan perut-dada membulatkan sambungan ketika kedua tulang di sekitarnya dipetakan. BVH terpilih, preset karakter terapan, pemetaan, nilai lengkungan, serta posisi/fokus kamera dipulihkan otomatis saat halaman dibuka; BVH yang diunggah disimpan di IndexedDB browser. Tidak ada tahap proyeksi ke 2D. Three.js dimuat sebagai dependensi lokal melalui npm.

Halaman [astronot_chibi_3d_cel_shaded.html](./astronot_chibi_3d_cel_shaded.html) membaca BVH terakhir, mapping rig, dan nilai lengkungan dari editor Mapping BVH, lalu memulai playback otomatis. Panjang tulang preset editor tidak dipakai; panjang proyeksi rig mengikuti bagian tubuh astronot. Kontrol **Tampilkan proyeksi tulang** memperlihatkan setiap ruas tulang yang termapping, termasuk kepala, tangan, dan kaki. Jika BVH tidak menyediakan ruas telapak terpisah, rig membentuknya dari ujung lengan bawah. Sepatu BVH berputar pada pivot bulat yang terlihat dengan lebar sisi-kiri/kanan dipersempit agar tidak melewati siluet sepatu dari depan; tinggi, panjang, dan posisi ke arah tumit diatur terpisah. Rotasi tubuh, kepala, telapak kaki, tas, sabuk, dan buckle mengikuti skala rotasi relatif pose awal; pitch kepala juga dapat dikoreksi secara langsung. Slider majukan/mundurkan kepala menggeser posisi helm maju atau mundur. Slider penurunan kaki hanya menggeser rantai tungkai; posisi dan orientasi sepatu tetap. Tombol **Simpan pengaturan karakter** menyimpan semua nilai kalibrasi pada profil **Astronot** di `mappings/characters.json` melalui `/api/astronaut-settings`, lalu dimuat kembali saat halaman dibuka. Profil yang sama juga dapat diterapkan pada Mapping BVH; kalibrasi tidak memakai `localStorage`. Halaman juga menerima BVH yang diunggah dan tetap menyimpan nilai lengkungan di browser.

Halaman [editor.html](./editor.html) menyajikan editor animasi studio 3D kosmik bergaya kartun *cel-shaded* dengan garis tepi hitam (*outlined*) menggunakan Theatre.js Studio dan Three.js. Proyek Theatre.js ini sudah dilengkapi keyframe bawaan sepanjang timeline 12 detik (tersimpan di `theatre-state.json` dan dimuat via `theatre-state.js`):
- **Earth**: Keyframe rotasi sumbu poros y (`0` hingga `2π`) untuk rotasi bumi mulus.
- **Clouds**: Keyframe rotasi y (`0` hingga `2.8π`) untuk efek awan berhanyut di atas benua.
- **Satellite**: Keyframe lintasan orbit miring 3D (posisi `x, y, z` dan rotasi `x, y, z`) mengitari bumi penuh.
- **Moon**: Keyframe orbit lunar 3D dengan orientasi terkunci menghadap bumi (*tidally locked*).
- **Astronaut**: Keyframe posisi `x, y, z`, rotasi tubuh, serta gerakan anggota tubuh (*head*, *left/right arms*, *left/right legs*) dalam gravitasi nol (*zero-G bobbing & waving*).

Semua pergerakan objek 100% dikendalikan oleh Theatre.js, sehingga menggeser playhead (*scrubbing*) atau mengedit keyframe di panel Theatre Studio langsung memperbarui preview 3D secara real-time. Tombol **Play/Pause** dan **Hide/Show Timeline** di navigasi bawah memudahkan kontrol pemutaran dan visibilitas timeline studio. Proyek Theatre dapat diekspor atau disimpan langsung melalui menu Studio. `npm start` otomatis membangun bundle Theatre.js lokal sebelum server berjalan.

## Memulihkan file dari backup

Commit `45fe38624c139f3ae5444bbe9b5a17bbb6ff25b6` ditandai sebagai tag `backup-2026-11-22` di GitHub. Jalankan `.\restore-from-backup.ps1` untuk memulihkan halaman astronot utama dari tag tersebut. Untuk file lain, berikan path relatif, misalnya `.\restore-from-backup.ps1 -Path "mappings\characters.json"`. Skrip meminta konfirmasi, menyimpan salinan file saat ini di folder sementara, dan mendukung simulasi dengan `-WhatIf`.

## Mengelola file BVH

Letakkan file `.bvh` di folder `bvh/`. Daftar pada dropdown dibaca dari folder tersebut saat halaman dibuka. Muat ulang halaman setelah menambahkan atau menghapus file.

Pemilihan file lokal melalui tombol unggah tetap tersedia.

## Penyimpanan mapping rig

Rig terakhir, pemetaan aktif, dan preset bernama disimpan oleh server ke `mappings/rigs.json`. File ini dapat disalin atau dicadangkan bersama proyek.

Preset bentuk karakter—panjang tiap tulang dan lengkungan default—disimpan terpisah di `mappings/characters.json`. Buat preset melalui slider global pada tab Editor, lalu pilih dan muat kembali dari daftar preset.

Pratinjau tab Editor memiliki tombol untuk menampilkan atau menyembunyikan rambut tanpa bentuk penutup kepala, slider panjang 1–500%, dan input jumlah helai 1–100 (default 10). Saat playback, helai mengikuti perpindahan dan rotasi kepala serta merespons gravitasi dan inersia dengan gerak teredam; pengaturan rambut tersimpan di browser.

Pada mode Rotasi, seret bulatan di atas kepala untuk memutar seluruh tubuh dengan poros di pangkal tulang perut. Pada mode Panjang, bulatan tersebut tetap memindahkan seluruh tubuh. Handle ini mengedit pose pada frame playhead; keyframe lain yang terpilih tidak ikut diubah. Saat dilepas, hanya posisi atau rotasi yang digerakkan yang disimpan, tanpa memuat ulang properti pose lainnya.

Panel **Nilai tiap tulang — panjang dan rotasi** berada di bagian paling bawah tab Editor dan dapat dibuka atau ditutup.

Panggul dan selangka memiliki kontrol bulat terpisah dari garis tulangnya agar mudah dipilih. Seret kontrol **S** (selangka) atau **P** (panggul) dalam mode **Panjang** untuk mengubah panjang, atau mode **Rotasi** untuk memutar tulang.

Kepala memiliki kontrol **↔** dan **↕** di luar bentuknya. Dalam mode **Panjang**, seret untuk mengatur lebar atau tinggi kepala; dalam mode **Rotasi**, seret untuk memutar kepala. Ekstrak BVH juga menyertakan perubahan bentuk kepala: pandangan menyamping memipihkan lebar, sedangkan menengadah atau menunduk memipihkan tinggi. Ujung leher tetap sedikit masuk ke bulatan kepala saat bentuknya dipipihkan.

Tombol **Reset tampilan** mengembalikan zoom/geser kamera, posisi tubuh, pose, serta panjang garis ke preset karakter yang sedang aktif. Keyframe yang tersimpan tetap dipertahankan.

Pratinjau Editor menampilkan garis lantai sebagai acuan posisi kaki pada pose netral.

Handle bulat untuk panjang/rotasi, kepala, pindah tubuh, dan IK ditempatkan di luar karakter pada posisi yang tetap relatif terhadap tengah tulang perut, agar tidak mengikuti gerakan anggota tubuh atau saling menumpuk. Penanda sendi tetap mengikuti tulangnya.

Kontrol **Panjang**, **Rotasi**, **Garis saja**, dan **Simpan ke Frame** berada pada toolbar melekat di atas dan tetap mudah dijangkau saat halaman digulir.

Pengaturan kamera Mapping BVH disimpan di `localStorage`, diterapkan ulang setiap kali BVH dimuat, dan disinkronkan ke slider kamera. Keyframe pose manual tetap disimpan terpisah di penyimpanan browser. Titik frame memiliki baris tersendiri di atas penggaris timeline: klik titik untuk memilih semua keyframe pada frame tersebut, Ctrl/Cmd-klik untuk menambahkan frame lain, atau seret dari titik untuk memilih rentang. Timeline bergulir otomatis saat pointer mendekati tepi kanan; Ctrl/Cmd saat menyeret menambahkan rentang ke seleksi yang sudah ada. Memilih nama properti hanya mengaktifkan layer, tidak memilih semua titik keyframe-nya. Saat mengedit tulang pada frame yang keyframenya belum ada, editor membuat keyframe hanya pada frame itu. Peredam getaran menghaluskan nilai di antara keyframe, tetapi nilai pada frame yang memiliki keyframe tetap persis. Manipulasi IK menyimpan rotasi rantai IK pada frame aktif dan melepas pin setelah drag, agar target IK tidak mengubah pose pada frame lain. Keyframe hasil impor tidak otomatis menjadi seleksi edit massal; perubahan ke beberapa frame hanya dilakukan saat beberapa keyframe pada track yang sama dipilih secara eksplisit.

Pratinjau Mapping BVH hanya menerapkan joint yang sudah dipetakan; tulang tanpa mapping tetap memakai bentuk preset. Panjang dan rotasi berasal dari proyeksi BVH 2D dan disesuaikan ke panjang karakter, dengan skala proyeksi dibatasi antara 65% dan 100% agar tulang dan kepala tidak tampak terlalu pipih atau melampaui panjang dasarnya. Batas yang sama dipakai pada JSON hasil ekstrak. Ukuran kepala tetap mengikuti karakter, sementara jarak kepala dari leher dan bentuknya mengikuti BVH. Saran seluruh rig hanya diterapkan bila tombolnya dipilih. Penanda wajah menunjukkan arah tolehan sebagai panduan visual 2D.
