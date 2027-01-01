export interface ObjectionCard {
  id: string;
  title: string;
  argument: string;
  points: number;
  strength: "strong" | "weak";
  judgeReply: string;
  followUp: string;
  tag: string;
}

export interface ObjectionTopic {
  id: string;
  category: string;
  title: string;
  openingStatement: string;
  cards: ObjectionCard[];
}

export interface DebateLogEntry {
  round: number;
  player: 1 | 2;
  playerName: string;
  cardTitle: string;
  cardArgument: string;
  points: number;
  isValid: boolean;
  judgeComment: string;
  nextDiscussion: string;
}

export interface JudgeVerdict {
  isValid: boolean;
  pointsDelta: number;
  target: "opponent" | "self";
  comment: string;
  nextDiscussion: string;
  replacementCard: ObjectionCard;
  source?: "ai" | "local";
}

export const OBJECTION_TOPICS: ObjectionTopic[] = [
  {
    id: "sekolah-plastik",
    category: "Lingkungan",
    title: "Apakah kantong plastik harus dilarang di kantin sekolah?",
    openingStatement:
      "Hakim membuka sidang: Plastik sekali pakai bikin sekolah penuh sampah! Bagaimana sanggahan kalian?",
    cards: [
      {
        id: "pl-1",
        title: "Bawa Tempat Makan",
        argument: "Membawa tumbler dan kotak makan sendiri jauh lebih hemat dan bersih!",
        points: 25,
        strength: "strong",
        judgeReply: "Sanggahan cerdas! Kebiasaan itu benar-benar mengurangi sampah plastik.",
        followUp: "Baik! Tapi bagaimana kalau ada siswa yang lupa membawa tempat makan?",
        tag: "Solusi",
      },
      {
        id: "pl-2",
        title: "Daur Ulang Kreatif",
        argument: "Plastik bersih bisa diolah jadi kerajinan tangan dan pot tanaman sekolah.",
        points: 20,
        strength: "strong",
        judgeReply: "Menarik! Itu bisa jadi proyek edukasi daur ulang yang keren.",
        followUp: "Kalau begitu, apakah sekolah perlu menyediakan bank sampah khusus?",
        tag: "Fakta",
      },
      {
        id: "pl-3",
        title: "Bungkus Daun",
        argument: "Kantin bisa memakai daun pisang atau kertas ramah lingkungan yang mudah terurai.",
        points: 30,
        strength: "strong",
        judgeReply: "Luar biasa! Tradisi ramah lingkungan ini sangat tepat untuk sekolah.",
        followUp: "Lanjut! Apakah harga makanan tetap terjangkau jika memakai daun?",
        tag: "Ide",
      },
      {
        id: "pl-4",
        title: "Buang di Sungai",
        argument: "Kalau sampah plastik banyak, tinggal dibuang saja ke selokan supaya hilang.",
        points: 25,
        strength: "weak",
        judgeReply: "Ditolak! Membuang sampah ke selokan justru menyebabkan banjir dan polusi.",
        followUp: "Ayo cari alasan yang lebih bertanggung jawab untuk menjaga lingkungan!",
        tag: "Opini",
      },
      {
        id: "pl-5",
        title: "Malas Cuci Piring",
        argument: "Pakai plastik terus saja karena mencuci piring itu bikin capek.",
        points: 20,
        strength: "weak",
        judgeReply: "Kurang tepat! Menjaga bumi jauh lebih penting daripada rasa malas.",
        followUp: "Coba ajukan argumen yang lebih masuk akal tentang sampah kantin.",
        tag: "Sikap",
      },
      {
        id: "pl-6",
        title: "Bank Sampah",
        argument: "Siswa bisa menukar botol plastik bersih dengan poin bintang di perpustakaan.",
        points: 25,
        strength: "strong",
        judgeReply: "Setuju! Sistem hadiah membuat anak-anak semangat memilah sampah.",
        followUp: "Bagaimana tanggapan lawan soal ide hadiah poin bintang ini?",
        tag: "Ide",
      },
      {
        id: "pl-7",
        title: "Bakar di Lapangan",
        argument: "Sisa plastik dibakar saja setiap sore di dekat kelas biar bersih.",
        points: 30,
        strength: "weak",
        judgeReply: "Keberatan ditolak keras! Asap plastik sangat berbahaya bagi pernapasan.",
        followUp: "Hakim mengingatkan: utamakan kesehatan dan udara bersih di sekolah!",
        tag: "Saran",
      },
      {
        id: "pl-8",
        title: "Peminjaman Gelas",
        argument: "Kantin menyediakan gelas pakai ulang yang dikembalikan setelah minum.",
        points: 20,
        strength: "strong",
        judgeReply: "Praktis sekali! Gelas pakai ulang memang terbukti mengurangi limbah.",
        followUp: "Sekarang kita bahas: bagaimana memastikan semua gelas kembali bersih?",
        tag: "Bukti",
      },
    ],
  },
  {
    id: "gadget-belajar",
    category: "Teknologi",
    title: "Bolehkah siswa SD memakai tablet saat jam belajar di kelas?",
    openingStatement:
      "Sidang dimulai! Apakah tablet membantu belajar atau justru bikin siswa tidak fokus?",
    cards: [
      {
        id: "gd-1",
        title: "Atur Timer Belajar",
        argument: "Tablet dipakai hanya 20 menit untuk kuis interaktif lalu ditutup lagi.",
        points: 25,
        strength: "strong",
        judgeReply: "Argumen seimbang! Aturan waktu membuat teknologi jadi alat belajar hebat.",
        followUp: "Nah, siapa yang sebaiknya bertugas mengawasi pemakaian timer itu?",
        tag: "Aturan",
      },
      {
        id: "gd-2",
        title: "Main Game Terus",
        argument: "Boleh dong, biar bisa diam-diam main game saat guru menjelaskan!",
        points: 25,
        strength: "weak",
        judgeReply: "Ditolak! Bermain game saat pelajaran jelas membuat siswa tertinggal materi.",
        followUp: "Fokus ya! Jelaskan manfaat atau aturan yang baik untuk tablet di kelas.",
        tag: "Opini",
      },
      {
        id: "gd-3",
        title: "Hemat Kertas Buku",
        argument: "E-book di tablet mengurangi pemakaian kertas sehingga ikut menjaga pohon.",
        points: 30,
        strength: "strong",
        judgeReply: "Poin mantap! Belajar digital juga bisa berdampak baik untuk hutan kita.",
        followUp: "Tapi apakah mata anak tetap aman jika membaca terlalu lama di layar?",
        tag: "Fakta",
      },
      {
        id: "gd-4",
        title: "Animasi Sains",
        argument: "Video eksperimen 3D di tablet bikin pelajaran IPA lebih mudah dipahami.",
        points: 20,
        strength: "strong",
        judgeReply: "Benar sekali! Visual yang menarik membantu siswa cepat mengerti konsep.",
        followUp: "Lawan, masihkah kamu punya alasan kenapa tablet perlu dibatasi?",
        tag: "Bukti",
      },
      {
        id: "gd-5",
        title: "Abaikan Penjelasan Guru",
        argument: "Kalau ada tablet, siswa tidak perlu mendengarkan guru lagi sama sekali.",
        points: 20,
        strength: "weak",
        judgeReply: "Sanggahan ditolak! Peran guru tetap nomor satu untuk membimbing siswa.",
        followUp: "Ayo berikan alasan yang mendukung kerja sama antara guru dan teknologi.",
        tag: "Sikap",
      },
      {
        id: "gd-6",
        title: "Mode Fokus Sekolah",
        argument: "Tablet sekolah bisa dikunci agar hanya membuka aplikasi pelajaran.",
        points: 25,
        strength: "strong",
        judgeReply: "Sangat logis! Fitur mode fokus mencegah siswa terdistraksi di kelas.",
        followUp: "Pembahasan lanjut: bagaimana jika koneksi internet di sekolah lambat?",
        tag: "Solusi",
      },
      {
        id: "gd-7",
        title: "Kabel di Lorong",
        argument: "Kalau baterai habis, siswa bebas colok kabel di tengah lorong kelas.",
        points: 20,
        strength: "weak",
        judgeReply: "Ditolak! Kabel melintang di lorong sangat berbahaya bagi keselamatan.",
        followUp: "Coba pikirkan cara yang aman untuk mengatur perangkat di kelas.",
        tag: "Saran",
      },
      {
        id: "gd-8",
        title: "Istirahat Mata",
        argument: "Setiap 15 menit melihat layar, siswa harus melihat ke luar jendela sejenak.",
        points: 25,
        strength: "strong",
        judgeReply: "Bijak sekali! Menjaga kesehatan mata wajib dilakukan saat memakai gadget.",
        followUp: "Bagus! Ada sanggahan tambahan soal penggunaan tablet untuk tugas kelompok?",
        tag: "Ide",
      },
    ],
  },
  {
    id: "kerja-kelompok",
    category: "Pancasila",
    title: "Apakah nilai kerja kelompok harus sama rata untuk semua anggota?",
    openingStatement:
      "Hakim bertanya: Bila satu tim membuat poster, adilkah semua anggota dapat nilai yang sama?",
    cards: [
      {
        id: "kk-1",
        title: "Catat Pembagian Tugas",
        argument: "Setiap anggota menulis bagian kerjanya supaya guru menilai dengan adil.",
        points: 30,
        strength: "strong",
        judgeReply: "Adil dan objektif! Catatan tugas membantu semua anggota bertanggung jawab.",
        followUp: "Bagus! Bagaimana jika ada teman yang kesulitan memahami tugasnya?",
        tag: "Solusi",
      },
      {
        id: "kk-2",
        title: "Saling Membantu",
        argument: "Jika ada teman yang lambat, anggota lain wajib membantu bukan memarahinya.",
        points: 25,
        strength: "strong",
        judgeReply: "Sesuai nilai gotong royong Pancasila! Kerja sama adalah kunci tim hebat.",
        followUp: "Lalu, apa yang dilakukan jika teman itu sengaja tidak mau ikut bekerja?",
        tag: "Nilai",
      },
      {
        id: "kk-3",
        title: "Satu Orang Saja",
        argument: "Lebih baik satu anak pintar saja yang mengerjakan semuanya biar cepat!",
        points: 25,
        strength: "weak",
        judgeReply: "Keberatan ditolak! Itu tidak adil dan membuat anggota lain tidak belajar.",
        followUp: "Hakim ingin mendengar solusi yang melibatkan seluruh anggota tim!",
        tag: "Opini",
      },
      {
        id: "kk-4",
        title: "Nilai Bonus Aktif",
        argument: "Nilai dasar sama, tapi yang aktif presentasi dan membantu dapat poin bonus.",
        points: 25,
        strength: "strong",
        judgeReply: "Kreatif dan sangat adil! Ini menghargai kerja tim sekaligus usaha pribadi.",
        followUp: "Lawan, setujukah kamu dengan ide nilai dasar ditambah bonus aktif?",
        tag: "Ide",
      },
      {
        id: "kk-5",
        title: "Hapus Nama Teman",
        argument: "Kalau tidak suka sama satu teman, coret saja namanya tanpa bicara dulu.",
        points: 20,
        strength: "weak",
        judgeReply: "Kurang tepat! Musyawarah harus diutamakan sebelum mengambil keputusan.",
        followUp: "Sampaikan sanggahan yang menjunjung sikap adil dan saling menghargai!",
        tag: "Sikap",
      },
      {
        id: "kk-6",
        title: "Musyawarah Tim",
        argument: "Sebelum mulai, semua anggota berdiskusi memilih peran sesuai keahlian masing-masing.",
        points: 20,
        strength: "strong",
        judgeReply: "Tepat sekali! Musyawarah sejak awal mencegah pertengkaran di akhir.",
        followUp: "Mari lanjutkan: perlukah ada ketua kelompok yang memimpin diskusi?",
        tag: "Fakta",
      },
      {
        id: "kk-7",
        title: "Tiru Karya Sebelah",
        argument: "Supaya semua dapat nilai tinggi, tinggal meniru karya kelompok sebelah.",
        points: 30,
        strength: "weak",
        judgeReply: "Ditolak! Menyontek melanggar kejujuran dan tidak bisa dibenarkan.",
        followUp: "Ayo berikan sanggahan yang jujur dan membangun semangat belajar!",
        tag: "Saran",
      },
      {
        id: "kk-8",
        title: "Evaluasi Jujur",
        argument: "Setelah tugas selesai, tiap anggota memberi nilai jujur untuk kerja teman setim.",
        points: 20,
        strength: "strong",
        judgeReply: "Bagus! Penilaian jujur melatih siswa menghargai usaha satu sama lain.",
        followUp: "Bagaimana mencegah agar penilaian antar teman tidak pilih kasih?",
        tag: "Bukti",
      },
    ],
  },
  {
    id: "pr-harian",
    category: "Pendidikan",
    title: "Apakah PR setiap hari benar-benar membantu siswa pintar?",
    openingStatement:
      "Hakim membuka perdebatan: PR bikin makin paham pelajaran, atau bikin waktu main habis?",
    cards: [
      {
        id: "pr-1",
        title: "Latihan Secukupnya",
        argument: "Cukup 3 soal latihan singkat agar materi di kelas tetap menempel di ingatan.",
        points: 25,
        strength: "strong",
        judgeReply: "Masuk akal! Latihan singkat dan rutin lebih efektif daripada soal menumpuk.",
        followUp: "Kalau soalnya sedikit, kapan waktu terbaik siswa mengerjakannya?",
        tag: "Solusi",
      },
      {
        id: "pr-2",
        title: "PR Proyek Seru",
        argument: "PR bisa diganti pengamatan seru di rumah seperti menanam kacang hijau.",
        points: 30,
        strength: "strong",
        judgeReply: "Ide brilian! Belajar lewat praktik membuat anak lebih antusias.",
        followUp: "Bagaimana dengan mata pelajaran berhitung seperti matematika?",
        tag: "Ide",
      },
      {
        id: "pr-3",
        title: "Suruh Kakak Kerjakan",
        argument: "Kalau PR susah, tinggal suruh kakak atau orang tua saja yang mengisi!",
        points: 25,
        strength: "weak",
        judgeReply: "Ditolak! Itu membuat siswa tidak berlatih dan tidak jujur pada guru.",
        followUp: "Ayo beri pendapat tentang cara belajar mandiri yang lebih baik!",
        tag: "Opini",
      },
      {
        id: "pr-4",
        title: "Libur PR Akhir Pekan",
        argument: "Sabtu dan Minggu bebas PR supaya anak bisa istirahat dan kumpul keluarga.",
        points: 25,
        strength: "strong",
        judgeReply: "Seimbang sekali! Istirahat yang cukup membantu otak siap belajar Senin.",
        followUp: "Setujukah lawan bahwa waktu istirahat sama pentingnya dengan latihan?",
        tag: "Aturan",
      },
      {
        id: "pr-5",
        title: "Sobek Halaman Buku",
        argument: "Kalau malas mengerjakan PR, pura-pura saja bukunya hilang di rumah.",
        points: 30,
        strength: "weak",
        judgeReply: "Keberatan ditolak! Berbohong bukan sikap pelajar yang bertanggung jawab.",
        followUp: "Hakim menunggu solusi jujur ketika siswa merasa kesulitan dengan PR!",
        tag: "Sikap",
      },
      {
        id: "pr-6",
        title: "Diskusi Orang Tua",
        argument: "PR ringan mengajak siswa bercerita ke orang tua tentang pelajaran hari ini.",
        points: 20,
        strength: "strong",
        judgeReply: "Hangat dan mendidik! Komunikasi dengan keluarga memperkuat pemahaman.",
        followUp: "Tapi bagaimana kalau orang tua sedang sibuk bekerja di malam hari?",
        tag: "Nilai",
      },
      {
        id: "pr-7",
        title: "Bandingkan Soal Sulit",
        argument: "PR menantang bikin siswa terbiasa berpikir, asal diberi petunjuk jelas.",
        points: 20,
        strength: "strong",
        judgeReply: "Benar! Tantangan dengan bimbingan melatih rasa percaya diri anak.",
        followUp: "Lawan, bagaimana cara memastikan PR tetap menyenangkan untuk semua?",
        tag: "Bukti",
      },
      {
        id: "pr-8",
        title: "Kerjakan Saat Upacara",
        argument: "Supaya tidak capek di rumah, PR dikerjakan diam-diam saat upacara bendera.",
        points: 20,
        strength: "weak",
        judgeReply: "Ditolak! Upacara bendera wajib diikuti dengan tertib dan penuh hormat.",
        followUp: "Ajukan cara mengatur waktu belajar yang lebih tertib dan disiplin!",
        tag: "Saran",
      },
    ],
  },
  {
    id: "jajanan-sehat",
    category: "Kesehatan",
    title: "Haruskah sekolah melarang semua jajanan manis di luar gerbang?",
    openingStatement:
      "Hakim mengetok meja: Jajanan manis memang enak, tapi aman tidak untuk kesehatan anak?",
    cards: [
      {
        id: "js-1",
        title: "Ganti Buah Segar",
        argument: "Kantin bisa menjual potongan buah segar dan jus alami tanpa gula berlebih.",
        points: 25,
        strength: "strong",
        judgeReply: "Segar dan menyehatkan! Buah alami memberi energi tanpa merusak gigi.",
        followUp: "Bagaimana supaya siswa tertarik membeli buah dibandingkan permen warna-warni?",
        tag: "Solusi",
      },
      {
        id: "js-2",
        title: "Makan Permen Seharian",
        argument: "Gula itu bikin semangat terus, jadi boleh makan permen sebanyak mungkin!",
        points: 25,
        strength: "weak",
        judgeReply: "Ditolak! Gula berlebihan justru bikin sakit gigi dan cepat lemas.",
        followUp: "Ayo sampaikan argumen yang menjaga keseimbangan energi dan kesehatan!",
        tag: "Opini",
      },
      {
        id: "js-3",
        title: "Cek Label Bersih",
        argument: "Sekolah cukup mengecek kebersihan dan bahan aman dari pedagang sekitar.",
        points: 30,
        strength: "strong",
        judgeReply: "Solusi adil! Siswa terlindungi dan pedagang tetap bisa berjualan jujur.",
        followUp: "Siapa saja yang sebaiknya ikut mengawasi kebersihan jajanan sekolah?",
        tag: "Aturan",
      },
      {
        id: "js-4",
        title: "Jadwal Jajan Jumat",
        argument: "Makanan manis dibatasi sedikit saja, misalnya khusus saat hari Jumat sehat.",
        points: 20,
        strength: "strong",
        judgeReply: "Ide moderat yang bijak! Anak belajar mengendalikan diri sejak dini.",
        followUp: "Lawan, lebih baik dibatasi jadwalnya atau dilarang total saja?",
        tag: "Ide",
      },
      {
        id: "js-5",
        title: "Bekal Buatan Rumah",
        argument: "Membawa bekal sehat dari rumah lebih terjamin kebersihannya dan hemat uang.",
        points: 25,
        strength: "strong",
        judgeReply: "Tepat sekali! Bekal rumah membantu tubuh kuat dan fokus di kelas.",
        followUp: "Apa tips agar bekal sehat dari rumah tidak cepat membosankan?",
        tag: "Bukti",
      },
      {
        id: "js-6",
        title: "Jangan Sikat Gigi",
        argument: "Tidak masalah makan manis terus, sikat gigi itu cukup seminggu sekali saja.",
        points: 30,
        strength: "weak",
        judgeReply: "Keberatan ditolak keras! Gigi harus disikat dua kali sehari agar sehat.",
        followUp: "Ingat ya, kesehatan tubuh dan gigi adalah modal utama belajar!",
        tag: "Saran",
      },
      {
        id: "js-7",
        title: "Edukasi Porsi Gula",
        argument: "Ajari siswa membaca jumlah gula di kemasan supaya bisa memilih sendiri.",
        points: 20,
        strength: "strong",
        judgeReply: "Sangat cerdas! Anak yang paham gizi akan membuat pilihan lebih bijak.",
        followUp: "Pembahasan lanjut: perlukah poster gizi dipasang di depan kantin?",
        tag: "Fakta",
      },
      {
        id: "js-8",
        title: "Beli Tanpa Cuci Tangan",
        argument: "Makan gorengan langsung habis main bola lebih seru tanpa cuci tangan.",
        points: 20,
        strength: "weak",
        judgeReply: "Ditolak! Kuman dari tangan kotor bisa menyebabkan sakit perut.",
        followUp: "Sampaikan kebiasaan sehat yang melindungi siswa saat jajan di sekolah!",
        tag: "Sikap",
      },
    ],
  },
  {
    id: "piket-kelas",
    category: "Kedisiplinan",
    title: "Perlukah siswa tetap piket kelas meski sekolah punya petugas kebersihan?",
    openingStatement:
      "Hakim membuka sidang: Kelas sudah ada petugasnya, masih wajibkah siswa ikut piket?",
    cards: [
      {
        id: "pk-1",
        title: "Latih Tanggung Jawab",
        argument: "Piket melatih siswa merapikan tempat belajarnya sendiri sejak kecil.",
        points: 25,
        strength: "strong",
        judgeReply: "Setuju! Tanggung jawab adalah kebiasaan baik yang berguna seumur hidup.",
        followUp: "Lalu, bagaimana pembagian tugas piket agar tidak terlalu berat?",
        tag: "Nilai",
      },
      {
        id: "pk-2",
        title: "Bantu Petugas Sekolah",
        argument: "Petugas mengurus banyak ruangan, jadi siswa wajib membantu merawat kelasnya.",
        points: 30,
        strength: "strong",
        judgeReply: "Sangat bijak! Saling membantu meringankan pekerjaan semua warga sekolah.",
        followUp: "Bagus! Apa yang membuat kegiatan piket terasa lebih menyenangkan?",
        tag: "Fakta",
      },
      {
        id: "pk-3",
        title: "Sembunyi Saat Piket",
        argument: "Mending langsung pulang cepat sebelum teman piket memanggil nama kita!",
        points: 25,
        strength: "weak",
        judgeReply: "Ditolak! Menghindari kewajiban membuat teman lain bekerja lebih berat.",
        followUp: "Coba ajukan alasan yang mencerminkan kerja sama dan disiplin!",
        tag: "Sikap",
      },
      {
        id: "pk-4",
        title: "Lomba Kelas Terbersih",
        argument: "Kalau ada lomba kelas bersih tiap bulan, semua siswa jadi semangat piket.",
        points: 20,
        strength: "strong",
        judgeReply: "Kreatif! Semangat sehat membuat kelas rapi sekaligus akrab.",
        followUp: "Lawan, adakah aturan lain supaya tidak ada sampah tersembunyi di laci?",
        tag: "Ide",
      },
      {
        id: "pk-5",
        title: "Lempar ke Kolong Meja",
        argument: "Supaya lantai cepat bersih, masukkan saja semua kertas ke kolong meja.",
        points: 30,
        strength: "weak",
        judgeReply: "Keberatan ditolak! Menyembunyikan sampah justru bikin kelas bau dan kotor.",
        followUp: "Hakim mengingatkan: kebersihan harus dilakukan dengan tuntas dan jujur!",
        tag: "Saran",
      },
      {
        id: "pk-6",
        title: "Piket Bergantian",
        argument: "Piket cukup 10 menit per hari secara bergilir agar siswa tetap punya waktu main.",
        points: 25,
        strength: "strong",
        judgeReply: "Adil dan rapi! Pembagian jadwal singkat tidak akan memberatkan siswa.",
        followUp: "Setujukah lawan bahwa 10 menit piket bersama sangat cepat selesai?",
        tag: "Solusi",
      },
      {
        id: "pk-7",
        title: "Jaga Kebersihan Bersama",
        argument: "Orang yang ikut menyapu kelas biasanya tidak akan mau membuang sampah sembarangan.",
        points: 20,
        strength: "strong",
        judgeReply: "Poin kuat! Rasa memiliki membuat siswa lebih peduli pada ruang kelas.",
        followUp: "Bagaimana kalau ada siswa yang tetap membuang bungkus makanan di lantai?",
        tag: "Bukti",
      },
      {
        id: "pk-8",
        title: "Sudah Bayar Sekolah",
        argument: "Karena sudah sekolah di sini, siswa bebas mengotori kelas sesuka hati.",
        points: 20,
        strength: "weak",
        judgeReply: "Ditolak! Menghargai sesama dan menjaga fasilitas umum adalah kewajiban semua.",
        followUp: "Sampaikan argumen yang menghormati petugas kebersihan dan teman sekelas!",
        tag: "Opini",
      },
    ],
  },
];

export function shuffleCards(cards: ObjectionCard[]): ObjectionCard[] {
  const arr = [...cards];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pickRandomTopic(excludeId?: string): ObjectionTopic {
  const pool = excludeId
    ? OBJECTION_TOPICS.filter((t) => t.id !== excludeId)
    : OBJECTION_TOPICS;
  const list = pool.length > 0 ? pool : OBJECTION_TOPICS;
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * Balanced 3-card dealing: guarantees each player starts with 2 strong cards and 1 weak/risky card
 * (when enough cards exist in the topic), shuffled so players still need to read and choose wisely.
 */
export function dealInitialHands(topic: ObjectionTopic): {
  p1Hand: ObjectionCard[];
  p2Hand: ObjectionCard[];
} {
  const strong = shuffleCards(topic.cards.filter((c) => c.strength === "strong"));
  const weak = shuffleCards(topic.cards.filter((c) => c.strength === "weak"));
  const stamp = Date.now();

  let p1Raw: ObjectionCard[];
  let p2Raw: ObjectionCard[];

  if (strong.length >= 4 && weak.length >= 2) {
    p1Raw = shuffleCards([strong[0], strong[1], weak[0]]);
    p2Raw = shuffleCards([strong[2], strong[3], weak[1]]);
  } else {
    const shuffled = shuffleCards(topic.cards);
    p1Raw = shuffled.slice(0, 3);
    p2Raw = shuffled.slice(3, 6);
  }

  return {
    p1Hand: p1Raw.map((c, i) => ({
      ...c,
      id: `${c.id}-p1-${stamp}-${i}`,
    })),
    p2Hand: p2Raw.map((c, i) => ({
      ...c,
      id: `${c.id}-p2-${stamp}-${i}`,
    })),
  };
}

export function drawReplacementCard(
  topic: ObjectionTopic,
  existingTitles: string[]
): ObjectionCard {
  const unused = topic.cards.filter((c) => !existingTitles.includes(c.title));
  const pool = unused.length > 0 ? unused : topic.cards;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  return {
    ...picked,
    id: `${picked.id}-r-${Date.now()}-${Math.floor(Math.random() * 999)}`,
  };
}

export function evaluateCardLocally(
  topic: ObjectionTopic,
  card: ObjectionCard,
  existingTitles: string[],
  context?: {
    playerName?: string;
    opponentName?: string;
    debateHistory?: DebateLogEntry[];
  }
): JudgeVerdict {
  const isValid = card.strength === "strong";
  const opponentName = context?.opponentName?.trim() || "Lawan";
  const playerName = context?.playerName?.trim() || "Pemain";

  const comment = isValid
    ? `${card.judgeReply} Kepercayaan hakim terhadap ${opponentName} menurun!`
    : `${card.judgeReply} Kepercayaan hakim terhadap ${playerName} menurun!`;

  const nextDiscussion =
    context?.debateHistory && context.debateHistory.length >= 2
      ? `${card.followUp} Giliran ${opponentName} menyanggah balik argumen "${card.title}"!`
      : `${card.followUp} Bagaimana tanggapanmu, ${opponentName}?`;

  return {
    isValid,
    pointsDelta: card.points,
    target: isValid ? "opponent" : "self",
    comment,
    nextDiscussion,
    replacementCard: drawReplacementCard(topic, existingTitles),
    source: "local",
  };
}
