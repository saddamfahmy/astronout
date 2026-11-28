# Editor Tulang

## Menjalankan aplikasi

Gunakan Node.js 18 atau lebih baru:

```text
npm start
```

Gunakan selalu browser dan alamat yang sama: `http://127.0.0.1:3000/editor.html` untuk editor utama dan `http://127.0.0.1:3000/narasi.html` untuk narasi. Editor tulang tersedia di `/Editor%20Tulang%20v7.html`, dan viewer BVH mandiri di `/index.html`. Terminal menampilkan alamat yang dapat dibuka, bukan `0.0.0.0`.

Penyimpanan browser terpisah untuk setiap browser/profil dan alamat (termasuk `localhost` dan port lain). Data pada alamat lama tidak dihapus atau otomatis dipindahkan: buka alamat lama di browser yang sama untuk menyalin data jika diperlukan. Jika sengaja menggunakan `PORT` lain, gunakan port itu secara konsisten.

## Bantu Narasi ElevenLabs

Buka `http://127.0.0.1:3000/narasi.html` untuk menulis narasi, memecahnya menjadi kalimat, menambahkan deskripsi animasi, memilih emosi, dan menyisipkan audio tag pada posisi kursor. Masukkan judul, Voice ID, API key, dan batas karakter total (maksimal 5.000); tombol **Proses semua** membuat TTS untuk kalimat yang belum memiliki audio. Setiap kalimat juga dapat diproses atau dibuat ulang sendiri.

Tag bawaan ditampilkan dalam bahasa Indonesia berdasarkan kategori, tetapi disisipkan dalam bahasa Inggris sesuai format ElevenLabs. Tag manual disisipkan sesuai teks yang dimasukkan.

Setiap kalimat memiliki naskah Indonesia terpisah dari teks Inggris untuk TTS. Tombol **Terjemahkan dengan Copilot** menyalin perintah ke clipboard dan mengirim naskah tersebut ke sesi Copilot CLI terpisah; hasil dengan tag yang sama diterapkan ke kedua kotak, dan narasi keseluruhan mengikuti teks TTS. Masuk ke GitHub Copilot CLI terlebih dahulu; penggunaan dapat menghabiskan kuota. Naskah dikirim ke Copilot dan dapat tersimpan di riwayat lokal CLI, jadi jangan masukkan rahasia. API key ElevenLabs tidak dikirim. Audio yang dibuat sebelum teks berubah tetap tersedia tetapi ditandai perlu dibuat ulang. Jika teks berubah selama permintaan berlangsung, hasil tidak diterapkan.

Draf terakhir dan API key disimpan di `localStorage` browser. Perubahan API key disimpan saat diketik; mengedit draf di tab lain tidak menimpa key. API key hanya dikirim saat meminta TTS dan tidak ditulis ke file proyek. File audio MP3 dan `narasi.json` disimpan oleh server pada `narasi/<judul>-<hash>/`. Tombol **Muat JSON tersimpan** memuat kembali proyek yang sesuai dengan judul.

TTS memakai endpoint ElevenLabs bertimestamp. JSON per kalimat menyimpan alignment karakter, `wordTimings` dengan waktu mulai/selesai dalam detik dan frame relatif 30 fps, `speechDurationSeconds`, serta `durationSeconds` dari metadata MP3 setelah audio dimuat oleh player. Pemutar audio memuat metadata MP3 secara otomatis dan durasinya disimpan kembali ke JSON.

Timeline editor memiliki layer **Narasi** di bawah efek suara. Tombol **+** memasukkan seluruh kalimat MP3 dari judul terpilih secara berurutan pada playhead; tombol **↻** memperbarui durasi, teks, dan deskripsi dari JSON narasi sambil mempertahankan posisi bar yang sudah diedit. Posisi bar disimpan di `mappings/narration-timeline.json`; klik untuk memilih, Ctrl/Cmd-klik untuk multi-select, seret untuk memindah, Ctrl/Cmd+C/V untuk salin/tempel, dan Ctrl/Cmd+Delete untuk menghapus. MP3 ikut diputar saat playback timeline berjalan.

Animasi peluncuran dan keluarnya astronot dapat dinonaktifkan melalui `enabled: false` di `animations/rocket-exit.json`. Generator menghapus hanya keyframe miliknya saat dinonaktifkan; efek peluncuran dan ledakan juga tidak diputar.

Scene **Adrift in Space** memakai jeda 12 frame antarbar narasi dan sequence 56 detik. Posisi/rotasi seluruh astronot, kamera, dan kontrol properti ilustrasi ditulis dalam `mappings/adrift-scene.json`; definisi stasiun dan ilustrasi ada di `objects/adrift-props.json`. Jalankan `node scripts/generate-adrift-state.mjs` setelah mengubah keyframe JSON, lalu `node scripts/generate-adrift-state.mjs --check`. Generator mengganti keyframe berawalan `adrift_scene_` dan menolak tabrakan dengan keyframe lain: edit keyframe miliknya pada JSON, bukan hanya di editor. Properti ilustrasi dapat diperiksa melalui Theatre Studio. Pose/rotasi tulang tidak termasuk dan dapat dibuat terpisah sebagai klip animasi JSON. Efek 8-bit disimpan di `animations/sound-cues.json` dan dinyalakan melalui tombol **Audio 8-bit**.

Di `editor-obj.html`, tombol **Mixamo FBX → Rig** mengimpor satu klip FBX dan me-retarget rotasi tulang ke rig visual Astronot Chibi sebagai keyframe preview. Translasi root dan gerakan jari tidak diterapkan; gunakan **Simpan JSON** untuk menyimpan hasil impor.

Klik nama layer pada Timeline Rig untuk membuka panel koreksinya. Slider mengatur rotasi XYZ (derajat), posisi XYZ dalam cm relatif terhadap root karakter, dan skala panjang tulang pada sumbu utamanya (10–300%); nilai yang sedang dipilih terlihat di samping setiap slider dan perubahan langsung diterapkan pada viewer. Tahan Shift saat menggeser slider rotasi untuk mengunci sudut ke kelipatan 90° positif atau negatif. Mode karakter global berlaku lintas animasi dan disimpan pada pengaturan karakter; mode animasi aktif hanya berlaku untuk klip terpilih dan disimpan bersama JSON animasinya. Kedua mode digabungkan saat preview untuk klip FBX maupun BVH.

Saat klip aktif dipilih, mode koreksi default adalah **Animasi aktif**, sehingga koreksi tersimpan bersama JSON klip tersebut. Pilih **Karakter global** jika koreksi harus berlaku untuk semua klip; status panel menjelaskan lingkup koreksi yang sedang dipakai.


Halaman [bvh-three.html](./bvh-three.html) menyediakan Mapping BVH dalam rig 3D Three.js. Panel mapping joint BVH dan tulang karakter berada di bagian paling bawah halaman dan dapat dibuka/tutup. Halaman ini memakai hierarchy tulang karakter 2D, preset mapping/preset karakter yang sama, serta playback BVH; hanya tulang karakter yang sudah dipetakan yang terlihat. Preset **Astronot** tersedia pada pilihan bentuk karakter, dengan proporsi tulang dan lengkungan yang sesuai. Rig karakter juga dibentuk sebagai `THREE.Skeleton`; opsi SkeletonHelper menampilkan overlay garis lurus untuk memeriksa hierarchy tanpa menggantikan bentuk lengkungan. Slider lengkungan siku, lutut, dan sambungan perut-dada membulatkan sambungan ketika kedua tulang di sekitarnya dipetakan. BVH terpilih, preset karakter terapan, pemetaan, nilai lengkungan, serta posisi/fokus kamera dipulihkan otomatis saat halaman dibuka; BVH yang diunggah disimpan di IndexedDB browser. Tidak ada tahap proyeksi ke 2D. Three.js dimuat sebagai dependensi lokal melalui npm.

Halaman [editor-obj.html](./editor-obj.html) membaca BVH terakhir dan memprioritaskan preset mapping bernama **terakhir** dari Mapping BVH; jika preset itu tidak tersedia, halaman memakai mapping aktif untuk sumber yang sama, lalu rig terakhir, dan terakhir saran bawaan. Nama preset yang benar-benar dipakai ditampilkan di status halaman. Mapping sisi mengikuti konvensi rig Astronot: BVH L dipasangkan ke rig R dan BVH R ke rig L. Arah setiap ruas memakai vektor joint-parent BVH seperti bvh-three; panjang rig mengikuti profil Astronot. Bentuk karakter dibuat prosedural mengikuti builder pada `astronot_chibi_3d_cel_shaded awal.html`, bukan dari JSON atau proyeksi tulang. Pivot bahu, lengan atas, dan lengan bawah mengikuti tiga assignment pada preset **terakhir**; joint BVH paling ujung yang dipetakan menggerakkan lengan bawah, bukan telapak. Telapak tangan tetap menjadi mesh yang mengikuti lengan bawah, tanpa assignment BVH tersendiri. Kaki memiliki pivot berantai pada panggul, lutut, dan pergelangan kaki; setiap pivot mengikuti tulang BVH yang sesuai dan arah rotasinya mengikuti konvensi yang sama dengan lengan. Telapak kaki memiliki pivot terpisah. Kontrol **Tampilkan proyeksi tulang** menampilkan ruas yang termapping tanpa menambahkan tulang yang tidak ada pada rig. Rotasi tubuh, kepala, anggota badan, dan telapak kaki mengikuti data BVH serta pengaturan kalibrasi; pitch kepala dapat dikoreksi secara langsung. Slider majukan/mundurkan kepala menggeser posisi helm maju atau mundur. Slider penurunan kaki hanya menggeser rantai tungkai. Tombol **Simpan pengaturan karakter** menyimpan semua nilai kalibrasi pada profil **Astronot** di `mappings/characters.json` melalui `/api/astronaut-settings`, lalu dimuat kembali saat halaman dibuka. Profil yang sama juga dapat diterapkan pada Mapping BVH; kalibrasi tidak memakai `localStorage`. Halaman juga menerima BVH yang diunggah dan tetap menyimpan nilai lengkungan di browser.

Pada viewer `editor-obj.html`, seret biasa untuk memutar kamera dan gunakan **Ctrl + seret kiri** untuk menggeser tampilan karakter di layar. Tombol **Reset Kamera** mengembalikan posisi dan fokus kamera.

Klip pada timeline BVH Astronot disimpan satu file per animasi di `animations/`, dengan nama file berasal dari nama animasi yang diinput. File menyimpan keyframe rig, skala kalibrasi klip, dan panjang tulang referensi, bukan mesh atau definisi karakter. ID keyframe menggunakan kumpulan ID tulang rig yang stabil; saat klip dibuka pada karakter dengan rig serupa, translasi lokal diskalakan menurut panjang tulang sumber dan target, sedangkan rotasi tetap sama. File lama di `mappings/character-animations.json` masih dibaca sebagai sumber migrasi; penyimpanan berikutnya menulis klip ke folder baru.

Properti `rigCorrections` per layer (rotasi, posisi relatif root dalam cm, dan skala panjang tulang) juga diterapkan saat klip dimainkan di `editor.html`; koreksinya dibaurkan bertahap saat transisi antar-klip.

Halaman [editor.html](./editor.html) menyajikan editor animasi studio 3D kosmik bergaya kartun *cel-shaded* dengan garis tepi hitam (*outlined*) menggunakan Theatre.js dan Three.js. Definisi model dan konfigurasi objek bawaan—termasuk hierarki mesh, geometri primitif, transformasi, material, tekstur, dan komponen—disimpan di folder `objects/` dan dimuat saat editor dibuka. `editor.js` menyediakan loader JSON generik; langit, latar belakang, bintang, dan sparkle tetap dibuat secara prosedural di kode. Contohnya, definisi lengkap lampu ada di `objects/lamp.json`. Proyek Theatre.js dilengkapi keyframe bawaan sepanjang timeline 12 detik (tersimpan di `theatre-state.json`, dimuat dan diperbarui melalui API server):
- **Earth**: Keyframe posisi `x, y, z` dan rotasi sumbu `x, y, z` untuk menggeser dan memutar bumi; animasi rotasi sumbu y bawaan tetap berjalan.
- **Clouds**: Keyframe posisi `x, y, z` dan rotasi sumbu `x, y, z` untuk menggeser dan memutar awan; animasi rotasi y bawaan tetap berjalan.
- **Satellite**: Keyframe lintasan orbit miring 3D (posisi `x, y, z` dan rotasi `x, y, z`) mengitari bumi penuh.
- **Moon**: Keyframe orbit lunar 3D dengan orientasi terkunci menghadap bumi (*tidally locked*).
- **Astronaut**: Keyframe posisi dan rotasi karakter pada sequence Theatre.js; gerakan rig tubuh dibaca dari klip animasi JSON.
- **Camera**: Keyframe posisi kamera dan titik fokus pada preset Overview, Satellite, Moon, dan Astronaut; track ini dapat di-scrub seperti objek lain.
- **Lamp**: Keyframe posisi sumber cahaya, rotasi housing lampu sumbu `x, y, z`, dan intensitas; marker lampu dan cahaya nyata selalu bergerak bersama.

Animasi Earth, Clouds, Satellite, Moon, Astronaut, Camera, dan Lamp mengikuti sequence Theatre.js dan berhenti saat di-pause. Memilih objek visual pada viewport atau baris timeline menyorot objek dan track, lalu menampilkan gizmo **Geser/Rotasi** dan input posisi X/Y/Z atau rotasi X/Y/Z dalam derajat. Gizmo mendukung sumbu World/Local dan snap opsional (0,25 unit atau 15°); perubahan disimpan sebagai keyframe pada playhead aktif, dan playback dijeda sementara selama drag. Tombol **Undo/Redo** membatalkan atau mengulangi perubahan; pintasan **Ctrl+Z** dan **Ctrl+Y** juga tersedia. Rotasi Camera tidak tersedia karena arahnya dikendalikan melalui track target kamera. Keyframe Lamp menggerakkan posisi marker sekaligus posisi dan intensitas cahaya nyata; panel lampu menampilkan nilainya dan tombol **Edit Keyframe Lampu** memilih track tersebut. Denyut beacon satelit juga tetap diturunkan dari waktu sequence; kelap-kelip bintang dekoratif berjalan independen. Kontrol orbit manual kamera hanya aktif saat playback dijeda. Tombol preset kamera memindahkan playhead ke keyframe Camera terkait. Timeline preview di bagian bawah menggerakkan sequence dan memperbarui preview 3D; penanda keyframe dibaca dari state Theatre. Timeline preview memanjang mengikuti keyframe atau klip terakhir, sehingga klip tidak dibatasi panjang sequence awal 12 detik. Kolom **IN/OUT** mengatur rentang playback, **Auto** mengikuti akhir konten, dan **Loop** mengulang rentang tersebut; bila Loop mati, playback berhenti di OUT. Track Theatre.js yang tidak memiliki keyframe setelah 12 detik mempertahankan pose terakhirnya, sementara klip Astronaut tetap dimainkan pada rentang yang lebih panjang. Pada layer Astronaut, tombol **Animasi JSON** menyisipkan klip dari pustaka `animations/` mulai dari playhead saat ini; bar klip mengikuti durasi animasi pada 30 fps. Keyframe di dalam klip JSON diinterpolasi; jika klip berakhir tanpa klip berikutnya, pose terakhir rig ditahan. Jika ada klip berikutnya, rig bertransisi selama hingga 8 frame menuju pose awal klip itu, termasuk jika kedua klip bersebelahan. Klip yang diterapkan dan frame awalnya disimpan di `mappings/astronaut-animation-timeline.json`. Posisi dan rotasi karakter tetap dikendalikan timeline Theatre.js, sementara pose rig selama klip berasal dari animasi JSON. Tombol **Edit Keyframes** beralih ke Theatre Studio untuk menyunting atau mengekspor proyek. Kedua mode timeline ditampilkan bergantian, bukan bertumpuk. `npm start` otomatis membangun bundle Theatre.js lokal sebelum server berjalan.

Logika halaman astronot dan editor berada di `astronot_chibi_3d_cel_shaded.js` dan `editor.js`, bukan di dalam HTML. Editor utama dan [editor-obj.html](./editor-obj.html) sama-sama memuat mesh, definisi rig, serta mapping dari [chibi-astronaut.json](./objects/chibi-astronaut.json). `editor-obj.html` digunakan untuk membuat atau mengimpor pose rig per keyframe dan menyimpan animasi sebagai file terpisah; editor utama menerapkan klip tersebut pada layer Astronaut tanpa menggantikan kontrol posisi/rotasi karakter di sequence Theatre.js. Kedua halaman memuat `cel-shaded.js` sebagai sumber bersama untuk gradien material toon, tekstur kain, tekstur visor, dan outline *inverted hull*. Helper bersama menyesuaikan color space tekstur untuk versi Three.js yang dipakai masing-masing halaman.

Kedua halaman memakai `BVHViewer.getMappedDirections` dari `app.js` untuk menghitung arah ruas dari posisi world joint dan parent yang sama. Pada [editor-obj.html](./editor-obj.html), yaw pelvis/hips relatif ke pose awal diterapkan sekali pada seluruh model, lalu arah tulang diubah ke ruang lokal karakter sekali sebelum menggerakkan pivot. Arah lengan, kaki, dan badan tidak dirata-ratakan dengan ruas tetangga atau arah netral, sehingga yaw maupun tekukan mengikuti pose BVH; panjang ruas tetap mengikuti proporsi Astronot.

Pada timeline preview, klik marker keyframe atau klip Astronaut untuk memilihnya, lalu seret untuk memindahkannya; keyframe mengikuti frame 30 fps dan klip yang bertumpuk ditolak. Tekan **Backspace** untuk menghapus item terpilih. Perubahan keyframe tersimpan ke `theatre-state.json`, sedangkan penempatan klip tersimpan di `mappings/astronaut-animation-timeline.json`; Backspace tidak menghapus item saat fokus berada di input.

Di `editor-obj.html`, menyimpan animasi dengan nama file JSON yang sudah dipakai akan mengganti data animasi tersebut. Animasi lama diganti di daftar penyimpanan, sementara ID klipnya dipertahankan agar penempatan yang sudah ada di timeline tetap terhubung.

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
