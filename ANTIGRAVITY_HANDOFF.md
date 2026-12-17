# EXAMFORGE — Google Antigravity Handoff Guide

เว็บแอปพลิเคชันระบบสอบภาษาอังกฤษออนไลน์สำหรับ **วิทยาลัยเทคนิคนางรอง** (รองรับระดับ ปวช. และ ปวส.) พร้อมเชื่อมต่อ Firebase Authentication และ Cloud Firestore

## 1. โครงสร้างไฟล์หลัก (Project Structure)

- `index.html` — โครงสร้าง UI ทั้งหมด (Single-Page Views + Modals ครบทุกบทบาท)
- `style.css` — ระบบออกแบบ CSS (Dark Navy + Academic Blue + Responsive + Print Styles)
- `script.js` — ลอจิกการทำงานทั้งหมด, RBAC, Real-time Firestore Listeners, Exam Engine และ Analytics
- `firebase-applet-config.json` — ค่าคอนฟิกเชื่อมต่อ Firebase Project & Firestore Database
- `firebase-blueprint.json` — โครงสร้าง Schema ของข้อมูลทั้งหมดใน Firestore
- `firestore.rules` — กฎความปลอดภัยฐานข้อมูล (Security Rules)
- `public/examforge-combined.html` — ไฟล์ HTML รวมทุกส่วนไว้ในไฟล์เดียวสำหรับส่งวิเคราะห์

## 2. หน้าจอและ UI ที่ออกแบบเสร็จสมบูรณ์แล้ว (Completed UI Views & Modals)

### หน้าจอหลัก (Views)
1. **Welcome & Role Selection (`#view-welcome`)**: หน้าแรกแนะนำแพลตฟอร์ม, การ์ดเข้าใช้งานครู/นักเรียน และปุ่มเข้าทำข้อสอบมาตรฐาน (`VOCAB-101`)
2. **Root Admin Dashboard (`#view-admin`)**: สำหรับ `Thanapipat161249@gmail.com`
   - KPI Cards สรุปผู้ใช้งาน, คำขอสิทธิ์ครู, จำนวนครู, จำนวนนักเรียน
   - ตารางอนุมัติคำขอสิทธิ์ครูผู้สอน (`teacher_requests`)
   - ตารางค้นหาและปรับเปลี่ยนบทบาทผู้ใช้งาน (`users`)
   - ตารางภาพรวมห้องเรียนทั้งวิทยาลัย (`classes`)
3. **Teacher Dashboard (`#view-teacher`)**:
   - **Overview (`#tab-overview`)**: สรุปสถิติ 4 ช่อง + รายการข้อสอบล่าสุด
   - **My Classes (`#tab-classes`)**: การ์ดห้องเรียน ปวช./ปวส. พร้อมรหัสเข้าห้อง 6 หลัก, ตารางอนุมัตินักเรียนเข้าห้อง และ Modal จัดการรายชื่อ (`#modal-class-roster`)
   - **My Exams (`#tab-exams`)**: ค้นหา กรองสถานะ/หมวดหมู่ ดูตัวอย่าง แก้ไข เปิด-ปิดรับสอบ และลบข้อสอบ
   - **Question Bank (`#tab-bank`)**: คลังข้อสอบแยกหมวดหมู่ พร้อมนำเข้าสร้างชุดข้อสอบได้ทันที
   - **Analytics (`#tab-analytics`)**: กราฟการกระจายคะแนน (Score Distribution), ความแม่นยำตามทักษะ (Topic Mastery), วิเคราะห์ข้อสอบรายข้อ และส่งออก CSV ภาษาไทย
   - **Settings (`#tab-settings`)**: คืนค่าชุดข้อสอบมาตรฐาน, Backup JSON และ Export HTML รวมชุดเดียว
4. **Exam Builder (`#view-exam-editor`)**: สร้าง/แก้ไขข้อสอบ, มอบหมายเฉพาะห้องเรียน, แถบสรุปจำนวนข้อและคะแนนรวมแบบเรียลไทม์, นำเข้าจากคลังข้อสอบ
5. **Student Portal (`#view-student-portal`)**:
   - แบนเนอร์สถานะรออนุมัติสิทธิ์ครู (`#pending-teacher-banner`) สำหรับบัญชี `pending_teacher`
   - กรอกรหัสเข้าสอบ (Access Code)
   - ห้องเรียนของฉัน (Enrolled Classes) + ปุ่มขอเข้าร่วมห้องเรียนด้วยรหัส 6 หลัก
   - ค้นหา/กรองชุดข้อสอบที่เปิดสอบตามสิทธิ์ห้องเรียน
   - ประวัติการสอบส่วนตัว (My Test History) และเปิดดูผลย้อนหลัง
6. **Pre-Exam Instructions (`#view-student-instructions`)**: แสดงรายละเอียดเวลา จำนวนข้อ คะแนนเต็ม และข้อกำหนดก่อนเริ่มจับเวลา
7. **Live Exam Session (`#view-exam-session`)**:
   - นาฬิกานับถอยหลัง (ส่งอัตโนมัติเมื่อหมดเวลา)
   - แถบความคืบหน้า (`#runner-progress-fill`)
   - ปุ่มปักธงไว้ทบทวน (`#btn-flag-question`) + แผนผังนำทางเลขข้อ (Navigator Palette)
8. **Results & Review (`#view-student-results`)**: แสดงเกรด ร้อยละ เวลาที่ใช้ เฉลยรายข้อพร้อมคำอธิบาย และปุ่มพิมพ์ใบผลคะแนน (`@media print`)

### หน้าต่างป๊อปอัพ (Modals)
- `#modal-auth`: เข้าสู่ระบบ (Google Sign-In / Email & Password), สมัครสมาชิกแยกช่องข้อมูล ปวช./ปวส. vs ครูผู้สอน + Eye Toggle, ลืมรหัสผ่าน
- `#modal-user-profile`: ดูและแก้ไขชื่อ, รหัสนักศึกษา/ครู, ระดับชั้น, กลุ่มห้อง และแผนกวิชา
- `#modal-create-class` / `#modal-class-roster` / `#modal-join-class`: ระบบสร้าง/จัดการสมาชิก/เข้าร่วมห้องเรียน
- `#modal-bank-item` / `#modal-import-bank` / `#modal-preview-exam` / `#modal-submit-confirm` / `#modal-delete-confirm` / `#modal-reset-confirm`

## 3. แนวทางต่อยอดแนะนำสำหรับ Google Antigravity

1. **Server-side Grading & Answer Key Protection**: ย้ายเฉลย (`correctAnswer`) ไปเก็บใน subcollection หรือตรวจคะแนนผ่าน Cloud Function / Backend API เพื่อไม่ให้ฝั่ง Client อ่านเฉลยได้ก่อนส่งข้อสอบ
2. **Exam Attempt Locking**: เพิ่มกฎป้องกันนักเรียนส่งซ้ำในชุดข้อสอบที่จำกัดจำนวนครั้ง (1 attempt per student)
3. **Rich Media / Audio Listening Tests**: เพิ่มการอัปโหลดไฟล์เสียง (MP3) หรือรูปภาพประกอบข้อสอบผ่าน Firebase Storage สำหรับข้อสอบ Listening Comprehension
