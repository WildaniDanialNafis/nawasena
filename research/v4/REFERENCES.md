# Rujukan metodologi

1. Revoredo, K., Djurica, D., & Mendling, J. (2021). A study into the practice of reporting software engineering experiments. *Empirical Software Engineering, 26*, Article 113. https://doi.org/10.1007/s10664-021-10007-3. Artikel ini menjadi rujukan untuk melaporkan tujuan/hipotesis, desain/faktor, unit eksperimental, proses dan lingkungan eksekusi, replikasi, analisis, serta faktor yang dapat memengaruhi hasil.
2. Runeson, P., & Höst, M. (2009). Guidelines for conducting and reporting case study research in software engineering. *Empirical Software Engineering, 14*, 131–164. https://doi.org/10.1007/s10664-008-9102-8. Rujukan untuk protokol, data collection yang terencana, rantai bukti, analisis dan threats to validity. Ini merupakan panduan case study, bukan mandat bahwa setiap eksperimen harus mengikuti desain tertentu.
3. Transaction Processing Performance Council (TPC). (2026, current specification retrieved 19 October 2026). *TPC Benchmark C (TPC-C), Version 5.11.0*. https://www.tpc.org/TPC_Documents_Current_Versions/pdf/tpc-c_v5.11.0.pdf. Digunakan hanya sebagai inspirasi umum untuk workload OLTP konkuren, variasi transaksi, integritas data, akses yang tidak seragam, dan pelaporan throughput/performa. Nawasena Stay bukan implementasi resmi TPC-C dan tidak mengklaim compliance atau skor TPC-C.

## Cara mengutip dalam skripsi

Pakai referensi pertama untuk alasan mengapa konfigurasi, faktor, unit eksperimen, seed, replikasi, lingkungan, pengumpulan dan analisis dilaporkan. Pakai referensi kedua bila skripsi menggunakan studi kasus aplikasi dalam konteks pengembangannya, termasuk chain of evidence dan threats to validity. Rujuk TPC-C hanya sebagai inspirasi konsep workload OLTP, jangan menyatakan distribusi atau angka dataset sintetis di generator berasal dari TPC-C.

Jumlah repetisi 30, 80 kamar, 500 tamu, occupancy hasil generator, rentang tarif dan skenario `hotspot/mixed/distributed` adalah pilihan desain lokal yang harus dijustifikasi atau dikalibrasi, bukan persyaratan yang ditetapkan oleh paper-paper ini.
