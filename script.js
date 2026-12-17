/**
 * ==============================================================================
 * EXAMFORGE - Main JavaScript Engine with Firebase Integration
 * ระบบสอบภาษาอังกฤษออนไลน์ รองรับ Firebase Authentication & Cloud Firestore
 * 
 * คุณสมบัติสำคัญ:
 * 1. Firebase Auth: Sign Up, Sign In, Forgot Password, Sign Out
 * 2. Teacher Passcode Security (รหัสยืนยันสิทธิ์ครูผู้สอน)
 * 3. Role-Based Access Control (RBAC): แยกสิทธิ์ระหว่าง ครูผู้สอน และ นักเรียน
 * 4. Cloud Firestore Shared Database: บันทึกและซิงค์ข้อมูล real-time ข้ามอุปกรณ์
 * 5. Automatic Fallback & Seeding: เติมข้อมูลข้อสอบตัวอย่างทันทีเมื่อเริ่มระบบใหม่
 * ==============================================================================
 */

// นำเข้า Firebase Modules
import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut as firebaseSignOut, 
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged 
} from 'firebase/auth';
import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  updateDoc, 
  deleteDoc, 
  collection, 
  query, 
  where, 
  orderBy, 
  onSnapshot, 
  getDocFromServer 
} from 'firebase/firestore';
import firebaseConfig from './firebase-applet-config.json';
import QRCode from 'qrcode';

// เริ่มต้นการทำงานของ Firebase
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId); /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);

// ตรวจสอบการเชื่อมต่อกับ Cloud Firestore
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('Firebase Firestore connection verified.');
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Firestore offline mode or initial connection pending.");
    }
  }
}
testConnection();

// ชนิดของการกระทำกับ Firestore สำหรับ Error Handling ตามมาตรฐาน
const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  showToast(error.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อฐานข้อมูล', 'error');
  throw new Error(JSON.stringify(errInfo));
}

// รหัสผ่านความปลอดภัยสำหรับการลงทะเบียนเป็นครูผู้สอน
const TEACHER_PASSCODE_KEY = 'TEACHER2026';

// อีเมลผู้ดูแลระบบหลัก (Root Administrator) สำหรับวิทยาลัยเทคนิคนางรอง
const ROOT_ADMIN_EMAIL = 'thanapipat161249@gmail.com';

// สถานะการทำงานของระบบ (Global Application State)
const AppState = {
  currentUser: null,       // { uid, name, email, role: 'admin' | 'teacher' | 'student' | 'pending_teacher', studentCode, level, gradeGroup, department }
  currentLanguage: 'th',   // 'th' หรือ 'en'
  currentView: 'view-welcome',
  activeTeacherTab: 'tab-overview',
  activeExamSession: null,
  examTimerInterval: null,
  timerSecondsRemaining: 0,
  userSelectedAnswers: {}, // จับคู่ questionIndex -> selectedOptionIndex (0-3)
  flaggedQuestions: {},    // จับคู่ questionIndex -> boolean (ปักธงไว้ทบทวน)
  currentQuestionIndex: 0,
  studentName: '',
  editingExamId: null,
  deleteTargetExamId: null,
  activeRosterClassId: null,
  
  // แคชข้อมูลจาก Cloud Firestore
  exams: [],
  attempts: [],
  personalAttempts: [],
  questionBank: [],
  classes: [],
  classMembers: [],
  teacherRequests: [],
  allUsers: [],
  enrolledClasses: []
};

// ==============================================================================
// 1. ข้อมูลตัวอย่างเริ่มต้น (SEED DATA)
// ==============================================================================

const SEED_EXAMS_TH = [
  {
    id: 'exam-vocab-101',
    title: 'การทดสอบคำศัพท์ภาษาอังกฤษธุรกิจและวิชาการ (Vocabulary Mastery)',
    description: 'ประเมินความรู้ด้านคำศัพท์ภาษาอังกฤษระดับกลางถึงสูง คำคุณศัพท์เชิงวิเคราะห์ และคำกริยาที่พบบ่อยในบทความวิชาการ',
    topic: 'Vocabulary',
    durationMinutes: 10,
    accessCode: 'VOCAB-101',
    visibility: 'immediate',
    status: 'published',
    teacherId: 'system-seed',
    teacherName: 'อ. ดร. ซาร่าห์ เจนกินส์',
    createdAt: '2026-10-20T09:00:00.000Z',
    questions: [
      {
        id: 'q-v1',
        text: 'The executive was searching for an astute advisor who could foresee potential market shifts. What does "astute" mean?',
        topic: 'Vocabulary',
        points: 10,
        options: [
          'Clever and perceptive (ฉลาด รอบรู้ และมีไหวพริบ)',
          'Careless and hurried (ประมาทและเร่งรีบ)',
          'Aggressive and intimidating (ก้าวร้าวและข่มขู่)',
          'Hesitant and indecisive (ลังเลและตัดสินใจไม่เด็ดขาด)'
        ],
        correctAnswer: 0,
        explanation: 'คำว่า "astute" หมายถึง ฉลาดหลักแหลม มีปฏิภาณไหวพริบในการประเมินสถานการณ์ได้อย่างแม่นยำ'
      },
      {
        id: 'q-v2',
        text: 'The instructions provided by the committee were completely ambiguous, causing widespread confusion. What does "ambiguous" mean?',
        topic: 'Vocabulary',
        points: 10,
        options: [
          'Direct and unequivocal (ชัดเจนและตรงไปตรงมา)',
          'Open to more than one interpretation (คลุมเครือ แปลความได้หลายแง่)',
          'Inspiring and poetic (สร้างแรงบันดาลใจและสละสลวย)',
          'Unnecessarily lengthy (ยาวเกินความจำเป็น)'
        ],
        correctAnswer: 1,
        explanation: '"ambiguous" หมายถึง กำกวม คลุมเครือ ตีความได้มากกว่าหนึ่งความหมาย'
      },
      {
        id: 'q-v3',
        text: 'Due to severe budget constraints, the college decided to defer campus renovations until next spring. What does "defer" mean?',
        topic: 'Vocabulary',
        points: 10,
        options: [
          'Cancel permanently (ยกเลิกถาวร)',
          'Postpone to a later time (ชะลอหรือเลื่อนเวลาออกไป)',
          'Speed up execution (เร่งดำเนินการให้เร็วขึ้น)',
          'Publicly condemn (ประณามต่อสาธารณะ)'
        ],
        correctAnswer: 1,
        explanation: '"defer" หมายถึง เลื่อนเวลาออกไป ชะลอไว้ก่อน (postpone)'
      },
      {
        id: 'q-v4',
        text: 'The community showed remarkable resilience in rebuilding their vocational center after the storm. What does "resilience" mean?',
        topic: 'Vocabulary',
        points: 10,
        options: [
          'The capacity to recover quickly from difficulties (ความสามารถในการฟื้นตัวอย่างรวดเร็วหลังเผชิญอุปสรรค)',
          'A habit of complaining during hardship (นิสัยชอบบ่นเวลาลำบาก)',
          'Total disregard for municipal authorities (การละเลยคำสั่งเจ้าหน้าที่)',
          'A desire to relocate immediately (ความต้องการย้ายถิ่นฐานทันที)'
        ],
        correctAnswer: 0,
        explanation: '"resilience" หมายถึง ความยืดหยุ่น ความสามารถในการฟื้นตัวกลับสู่สภาพเดิมได้ดีหลังประสบวิกฤต'
      },
      {
        id: 'q-v5',
        text: 'The research scientist presented empirical evidence to support her breakthrough hypothesis. What does "empirical" mean?',
        topic: 'Vocabulary',
        points: 10,
        options: [
          'Purely speculative and unverified (เป็นการคาดเดาและยังไม่พิสูจน์)',
          'Derived from verifiable observation or experience (ได้จากการสังเกตหรือการทดลองจริงเชิงประจักษ์)',
          'Derived solely from philosophical theory (มาจากทฤษฎีปรัชญาล้วนๆ)',
          'Copied from historical folklore (คัดลอกมาจากนิทานพื้นบ้าน)'
        ],
        correctAnswer: 1,
        explanation: '"empirical" หมายถึง เชิงประจักษ์ ซึ่งได้จากการสังเกต การทดลอง หรือประสบการณ์จริง'
      }
    ]
  },
  {
    id: 'exam-gram-201',
    title: 'แบบทดสอบไวยากรณ์และกาลเวลาภาษาอังกฤษ (Grammar & Tenses)',
    description: 'ทดสอบความแม่นยำเรื่องประโยคเงื่อนไข (Conditionals), กริยาสอดคล้องกับประธาน (Subject-Verb Agreement) และ Tenses',
    topic: 'Grammar',
    durationMinutes: 12,
    accessCode: 'GRAM-201',
    visibility: 'immediate',
    status: 'published',
    teacherId: 'system-seed',
    teacherName: 'อ. ดร. ซาร่าห์ เจนกินส์',
    createdAt: '2026-10-22T11:30:00.000Z',
    questions: [
      {
        id: 'q-g1',
        text: 'If the engineering team _______ the safety inspection earlier, the production delay would have been avoided.',
        topic: 'Grammar',
        points: 10,
        options: [
          'conducted',
          'had conducted',
          'has conducted',
          'would conduct'
        ],
        correctAnswer: 1,
        explanation: 'โครงสร้าง Third Conditional (เงื่อนไขในอดีตที่ตรงข้ามกับความเป็นจริง): If + had + V.3, would have + V.3 ดังนั้นข้อนี้ต้องใช้ "had conducted"'
      },
      {
        id: 'q-g2',
        text: 'Neither the head principal nor the teachers _______ informed about the unexpected schedule change.',
        topic: 'Grammar',
        points: 10,
        options: [
          'was',
          'were',
          'is',
          'has been'
        ],
        correctAnswer: 1,
        explanation: 'เมื่อประธานเชื่อมด้วย "Neither... nor" กริยาจะต้องผันตามประธานตัวที่อยู่ใกล้กริยาที่สุด ("the teachers" เป็นพหูพจน์ ในรูปอดีตจึงใช้ "were")'
      },
      {
        id: 'q-g3',
        text: 'By November next year, Dr. Montgomery _______ educational research at Oxford for twenty-five years.',
        topic: 'Tenses',
        points: 10,
        options: [
          'will be conducting',
          'will have been conducting',
          'has conducted',
          'is conducting'
        ],
        correctAnswer: 1,
        explanation: 'Future Perfect Continuous Tense (will have been + V-ing) ใช้บอกการกระทำที่จะดำเนินต่อเนื่องไปจนถึงจุดหนึ่งในอนาคต'
      },
      {
        id: 'q-g4',
        text: 'The keynote speaker, _______ lecture captivated the entire audience, received an honorary professorship.',
        topic: 'Grammar',
        points: 10,
        options: [
          'who',
          'whom',
          'whose',
          'which'
        ],
        correctAnswer: 2,
        explanation: 'ใช้ประพันธสรรพนาม "whose" เพื่อแสดงความเป็นเจ้าของ ขยายคำนาม "lecture" (การบรรยายของวิทยากร)'
      },
      {
        id: 'q-g5',
        text: 'Hardly _______ the examination room when the warning bell sounded.',
        topic: 'Grammar',
        points: 10,
        options: [
          'had the candidates entered',
          'the candidates entered',
          'have the candidates entered',
          'did the candidates entered'
        ],
        correctAnswer: 0,
        explanation: 'ไวยากรณ์ Inversion: เมื่อขึ้นต้นประโยคด้วยคำปฏิเสธอย่าง "Hardly" จะต้องสลับโครงสร้างเป็น Hardly + had + ประธาน + V.3 ... when'
      }
    ]
  },
  {
    id: 'exam-read-301',
    title: 'การอ่านจับใจความและคิดวิเคราะห์ (Reading Comprehension)',
    description: 'บทความทดสอบการอ่านจับใจความสำคัญ การอนุมานความหมาย และการวิเคราะห์เจตนาของผู้เขียน',
    topic: 'Reading',
    durationMinutes: 15,
    accessCode: 'READ-301',
    visibility: 'immediate',
    status: 'published',
    teacherId: 'system-seed',
    teacherName: 'อ. ดร. ซาร่าห์ เจนกินส์',
    createdAt: '2026-10-24T14:15:00.000Z',
    questions: [
      {
        id: 'q-r1',
        text: 'Passage: "In sustainable architecture, passive solar design exploits building orientation to harvest daylight and thermal mass, dramatically lowering reliance on fossil-fuel heating." What is the primary benefit described?',
        topic: 'Reading',
        points: 10,
        options: [
          'Eliminating all construction material costs (ลดค่าก่อสร้างทั้งหมด)',
          'Minimizing artificial energy dependence through natural orientation (ลดการพึ่งพาพลังงานเชื้อเพลิงโดยใช้ทิศทางแสงธรรมชาติ)',
          'Preventing building wear caused by seasonal rainfall (ป้องกันการสึกหรอจากฝน)',
          'Decorating city skylines with glass facades (การตกแต่งอาคารด้วยกระจก)'
        ],
        correctAnswer: 1,
        explanation: 'บทความระบุชัดเจนว่าการออกแบบอาคารแบบโซลาร์ทางอ้อมช่วยลดการพึ่งพาพลังงานจากเชื้อเพลิงฟอสซิลได้อย่างมาก'
      },
      {
        id: 'q-r2',
        text: 'Passage: "Although initial capital outlays for green rooftop installations remain steep, longitudinal data reveals a twenty-year net savings via roof lifespan extension and reduced HVAC overhead." What can be inferred?',
        topic: 'Reading',
        points: 10,
        options: [
          'Green roofs always lead to immediate bankruptcy (หลังคาสีเขียวทำให้ขาดทุนเสมอ)',
          'The long-term economic dividends outweigh the initial high cost (ประโยชน์ทางเศรษฐกิจระยะยาวคุ้มค่ากว่าต้นทุนติดตั้งเริ่มแรก)',
          'HVAC equipment requires total removal in green buildings (ต้องถอดระบบแอร์ออกทั้งหมด)',
          'Rooftop vegetation is unsuitable for urban structures (การปลูกพืชบนดาดฟ้าไม่เหมาะกับเมือง)'
        ],
        correctAnswer: 1,
        explanation: 'อนุมานได้ว่าแม้การติดตั้งเริ่มแรกจะมีราคาสูง แต่ในระยะยาว 20 ปี จะประหยัดค่าใช้จ่ายได้คุ้มค่ากว่า'
      },
      {
        id: 'q-r3',
        text: 'In architectural discourse, what does the term "urban heat island effect" primarily emphasize?',
        topic: 'Reading',
        points: 10,
        options: [
          'Tropical resort tourism expansions (การท่องเที่ยวเกาะเขตร้อน)',
          'Significantly higher temperatures in dense metropolitan areas compared to rural surroundings (อุณหภูมิในเขตเมืองที่สูงกว่าแถบชนบทอย่างเห็นได้ชัด)',
          'Underground subway ventilation fires (ไฟไหม้ในอุโมงค์รถไฟใต้ดิน)',
          'Household radiators running during summer months (การเปิดเครื่องทำความร้อนในฤดูร้อน)'
        ],
        correctAnswer: 1,
        explanation: 'ปรากฏการณ์เกาะความร้อนในเมือง (Urban Heat Island) หมายถึง พื้นที่เขตเมืองมีอุณหภูมิสูงกว่าแถบชนบทโดยรอบเนื่องจากตึกคอนกรีตและการสะสมความร้อน'
      },
      {
        id: 'q-r4',
        text: 'Which tone best reflects an author advocating for mandatory high-efficiency insulation in municipal building codes?',
        topic: 'Reading',
        points: 10,
        options: [
          'Sarcastic and aloof (ประชดประชันและเย็นชา)',
          'Urgent and pragmatic (เร่งด่วนและเน้นนำไปปฏิบัติได้จริง)',
          'Nostalgic for traditional masonry (โหยหาอาคารก่ออิฐแบบโบราณ)',
          'Passive and uninterested (นิ่งเฉยและไม่ใส่ใจ)'
        ],
        correctAnswer: 1,
        explanation: 'น้ำเสียงในการเรียกร้องเชิงนโยบายเพื่อประโยชน์ด้านพลังงานคือการเน้นย้ำความสำคัญเร่งด่วนและเน้นการปฏิบัติจริง (Urgent and pragmatic)'
      }
    ]
  }
];

const SEED_QUESTION_BANK_TH = [
  {
    id: 'qb-1',
    text: 'Choose the word that best completes the sentence: "The candidate gave a _______ response that avoided addressing the direct inquiry."',
    topic: 'Vocabulary',
    points: 10,
    options: ['evasive (บ่ายเบี่ยง หลีกเลี่ยง)', 'diligent (ขยันขันแข็ง)', 'candid (เปิดเผย ตรงไปตรงมา)', 'vivacious (ร่าเริงแจ่มใส)'],
    correctAnswer: 0,
    explanation: '"evasive" หมายถึง หลีกเลี่ยงการตอบตรงๆ หรือบ่ายเบี่ยง'
  },
  {
    id: 'qb-2',
    text: 'Select the correct sentence with proper punctuation and semicolon usage:',
    topic: 'Grammar',
    points: 10,
    options: [
      'The seminar was thoroughly informative; however, the venue was rather cramped.',
      'The seminar was thoroughly informative, however; the venue was rather cramped.',
      'The seminar was thoroughly informative; however the venue, was rather cramped.',
      'The seminar was thoroughly informative however, the venue was rather cramped.'
    ],
    correctAnswer: 0,
    explanation: 'เมื่อเชื่อม 2 ประโยคสมบูรณ์ด้วยคำเชื่อมเช่น however จะต้องใส่เครื่องหมายอัฒภาค (;) ด้านหน้า และเครื่องหมายจุลภาค (,) ด้านหลัง'
  },
  {
    id: 'qb-3',
    text: 'Identify the tense in: "By the time the flight landed, the conference delegates had already arrived."',
    topic: 'Tenses',
    points: 10,
    options: ['Past Perfect Tense', 'Past Continuous Tense', 'Present Perfect Tense', 'Future Perfect Tense'],
    correctAnswer: 0,
    explanation: '"had already arrived" เป็นโครงสร้าง Past Perfect (had + V.3) แสดงเหตุการณ์ที่เกิดขึ้นและสิ้นสุดลงก่อนอีกเหตุการณ์หนึ่งในอดีต'
  }
];

// ==============================================================================
// 2. ระบบ FIREBASE AUTHENTICATION & ROLE-BASED ACCESS CONTROL (RBAC)
// ==============================================================================

function initAuthListener() {
  onAuthStateChanged(auth, async (firebaseUser) => {
    if (firebaseUser) {
      try {
        // ตรวจสอบ Root Admin โดยอัตโนมัติจากอีเมล Thanapipat161249@gmail.com
        const isRootAdmin = firebaseUser.email && firebaseUser.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase();

        // ดึงข้อมูลโปรไฟล์ผู้ใช้งานจาก Firestore /users/{uid}
        const userDocRef = doc(db, 'users', firebaseUser.uid);
        let role = isRootAdmin ? 'admin' : 'student';
        let name = firebaseUser.displayName || firebaseUser.email?.split('@')[0] || (isRootAdmin ? 'ผู้ดูแลระบบหลัก' : 'ผู้ใช้งาน');
        let profileExtra = {};

        try {
          const userSnap = await getDoc(userDocRef);
          if (userSnap.exists()) {
            const uData = userSnap.data();
            role = isRootAdmin ? 'admin' : (uData.role || 'student');
            name = uData.name || name;
            profileExtra = uData;
            
            // หากเป็น Root Admin แต่ข้อมูลเดิมยังไม่ได้ตั้ง role: 'admin' ให้อัปเดตอัตโนมัติ
            if (isRootAdmin && uData.role !== 'admin') {
              await setDoc(userDocRef, { ...uData, role: 'admin' }, { merge: true });
            }
          } else {
            // หากยังไม่มี Document ให้บันทึกอัตโนมัติ
            const initData = {
              uid: firebaseUser.uid,
              name: name,
              email: firebaseUser.email,
              role: role,
              createdAt: new Date().toISOString()
            };
            await setDoc(userDocRef, initData);
            profileExtra = initData;
          }
        } catch (profileErr) {
          console.warn('Profile read/write note:', profileErr);
        }

        AppState.currentUser = {
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          name: name,
          role: role,
          ...profileExtra
        };
        AppState.studentName = name;

        // อัปเดตส่วนหัวของเว็บ (Header UI)
        updateHeaderUserUI();

        // นำทางตามบทบาทเมื่ออยู่ที่หน้าแรก
        if (AppState.currentView === 'view-welcome') {
          if (role === 'admin') {
            navigateTo('view-admin');
          } else if (role === 'teacher') {
            navigateTo('view-teacher', 'tab-overview');
          } else {
            navigateTo('view-student-portal');
          }
        }

        // เริ่มต้น Listener ข้อมูล Real-time ตามสิทธิ์ของผู้ใช้
        listenToRealtimeData();

      } catch (err) {
        console.error('Error handling auth state:', err);
      }
    } else {
      // ผู้ใช้ Log out หรือยังไม่ได้ล็อกอิน
      AppState.currentUser = null;
      AppState.studentName = '';
      if (unsubscribeExams) unsubscribeExams();
      if (unsubscribeAttempts) unsubscribeAttempts();
      if (unsubscribePersonal) unsubscribePersonal();
      if (unsubscribeBank) unsubscribeBank();
      if (unsubscribeClasses) unsubscribeClasses();
      if (unsubscribeClassMembers) unsubscribeClassMembers();
      if (unsubscribeEnrolledClasses) unsubscribeEnrolledClasses();
      if (unsubscribeTeacherRequests) unsubscribeTeacherRequests();
      if (unsubscribeUsers) unsubscribeUsers();

      // แสดงข้อสอบตัวอย่างให้ผู้เยี่ยมชมเห็นทันที
      AppState.exams = SEED_EXAMS_TH;
      AppState.attempts = [];
      AppState.personalAttempts = [];
      AppState.questionBank = [];
      AppState.classes = [];
      AppState.classMembers = [];
      AppState.enrolledClasses = [];

      updateHeaderUserUI();
      renderStudentPortalExams();
      listenToPublicExams();
    }
  });
}

function listenToPublicExams() {
  if (unsubscribeExams) unsubscribeExams();
  try {
    const examsRef = collection(db, 'exams');
    unsubscribeExams = onSnapshot(examsRef, (snapshot) => {
      const loadedExams = [];
      snapshot.forEach(docSnap => {
        loadedExams.push({ id: docSnap.id, ...docSnap.data() });
      });
      if (loadedExams.length > 0) {
        AppState.exams = loadedExams;
      } else {
        AppState.exams = SEED_EXAMS_TH;
      }
      renderStudentPortalExams();
      renderOverviewRecentExams();
      renderFullExamsTable();
    }, (err) => {
      console.warn('Public exams listener notice:', err);
    });
  } catch (e) {
    console.warn('Unable to attach public exams listener:', e);
  }
}

function updateHeaderUserUI() {
  const loggedOutGroup = document.getElementById('auth-logged-out-group');
  const loggedInGroup = document.getElementById('auth-logged-in-group');
  const navAdminBtn = document.getElementById('nav-admin-btn');
  const navTeacherBtn = document.getElementById('nav-teacher-btn');
  const navStudentBtn = document.getElementById('nav-student-btn');

  const u = AppState.currentUser;

  if (u) {
    if (loggedOutGroup) loggedOutGroup.style.display = 'none';
    if (loggedInGroup) loggedInGroup.style.display = 'flex';

    const avatarEl = document.getElementById('header-user-avatar');
    const nameEl = document.getElementById('header-user-name');
    const roleEl = document.getElementById('header-user-role');

    if (avatarEl) avatarEl.textContent = (u.name || u.email || '?').charAt(0).toUpperCase();
    if (nameEl) nameEl.textContent = u.name || u.email;
    
    if (roleEl) {
      if (u.role === 'admin') {
        roleEl.textContent = '🛡️ ผู้ดูแลระบบ';
        roleEl.className = 'auth-user-role-tag admin';
      } else if (u.role === 'teacher') {
        roleEl.textContent = '👨‍🏫 ครูผู้สอน';
        roleEl.className = 'auth-user-role-tag teacher';
      } else if (u.role === 'pending_teacher') {
        roleEl.textContent = '⏳ รออนุมัติครู';
        roleEl.className = 'auth-user-role-tag pending';
      } else {
        roleEl.textContent = '🎓 นักเรียน ปวช./ปวส.';
        roleEl.className = 'auth-user-role-tag student';
      }
    }

    // RBAC ควบคุมการมองเห็นเมนูนำทาง
    if (u.role === 'admin') {
      if (navAdminBtn) navAdminBtn.style.display = 'inline-flex';
      if (navTeacherBtn) navTeacherBtn.style.display = 'inline-flex';
      if (navStudentBtn) navStudentBtn.style.display = 'inline-flex';
    } else if (u.role === 'teacher') {
      if (navAdminBtn) navAdminBtn.style.display = 'none';
      if (navTeacherBtn) navTeacherBtn.style.display = 'inline-flex';
      if (navStudentBtn) navStudentBtn.style.display = 'inline-flex';
    } else {
      if (navAdminBtn) navAdminBtn.style.display = 'none';
      if (navTeacherBtn) navTeacherBtn.style.display = 'none';
      if (navStudentBtn) navStudentBtn.style.display = 'inline-flex';
    }

    // อัปเดตข้อมูลผู้สอนใน Sidebar ของแดชบอร์ดครู
    const sidebarTeacherName = document.getElementById('sidebar-teacher-name');
    const sidebarTeacherDept = document.getElementById('sidebar-teacher-dept');
    const sidebarTeacherAvatar = document.getElementById('sidebar-teacher-avatar');
    if (sidebarTeacherName && (u.role === 'teacher' || u.role === 'admin')) {
      sidebarTeacherName.textContent = u.name;
    }
    if (sidebarTeacherDept && u.department) {
      sidebarTeacherDept.textContent = `${u.department} • วท.นางรอง`;
    }
    if (sidebarTeacherAvatar) {
      sidebarTeacherAvatar.textContent = (u.name || 'TC').slice(0, 2).toUpperCase();
    }

    // อัปเดตชื่อในช่องชื่อของพอร์ทัลนักเรียน
    const studentInput = document.getElementById('student-name-input');
    if (studentInput) {
      studentInput.value = u.name;
    }

    // แสดงแบนเนอร์รออนุมัติครูหากบทบาทเป็น pending_teacher
    const pendingBanner = document.getElementById('pending-teacher-banner');
    if (pendingBanner) {
      pendingBanner.style.display = u.role === 'pending_teacher' ? 'flex' : 'none';
    }

  } else {
    // ผู้ใช้ยังไม่เข้าสู่ระบบ
    if (loggedOutGroup) loggedOutGroup.style.display = 'flex';
    if (loggedInGroup) loggedInGroup.style.display = 'none';
    if (navAdminBtn) navAdminBtn.style.display = 'none';
    if (navTeacherBtn) navTeacherBtn.style.display = 'none';
    if (navStudentBtn) navStudentBtn.style.display = 'none';
    const pendingBanner = document.getElementById('pending-teacher-banner');
    if (pendingBanner) pendingBanner.style.display = 'none';
  }
}

// ฟังก์ชันสมัครสมาชิก (Sign Up) พร้อมรองรับข้อมูลอาชีวศึกษา วิทยาลัยเทคนิคนางรอง
async function handleUserRegistration(userData) {
  const {
    name,
    email,
    password,
    confirmPassword,
    role,
    studentCode,
    studentLevel,
    studentGroup,
    studentDept,
    teacherDept,
    teacherCode,
    teacherPasscode
  } = userData;

  if (!name.trim()) {
    showToast('กรุณากรอกชื่อ-นามสกุลจริง', 'error');
    return;
  }
  if (!email.trim()) {
    showToast('กรุณากรอกอีเมล', 'error');
    return;
  }
  if (password.length < 6) {
    showToast('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร', 'error');
    return;
  }
  if (password !== confirmPassword) {
    showToast('รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน', 'error');
    return;
  }

  // ตรวจสอบ Root Admin
  const isRootAdmin = email.trim().toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase();

  let finalRole = role;
  if (isRootAdmin) {
    finalRole = 'admin';
  } else if (role === 'teacher') {
    if (teacherPasscode && teacherPasscode.trim() === TEACHER_PASSCODE_KEY) {
      finalRole = 'teacher';
    } else {
      // ส่งคำขอเป็นครูเพื่อรอ Admin อนุมัติ
      finalRole = 'pending_teacher';
    }
  } else {
    finalRole = 'student';
  }

  try {
    showToast('กำลังลงทะเบียนบัญชีวิทยาลัยเทคนิคนางรอง...', 'info');
    const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const user = userCredential.user;

    const userProfile = {
      uid: user.uid,
      name: name.trim(),
      email: email.trim(),
      role: finalRole,
      createdAt: new Date().toISOString()
    };

    if (finalRole === 'student') {
      userProfile.studentCode = studentCode?.trim() || '';
      userProfile.level = studentLevel || 'ปวช.';
      userProfile.gradeGroup = studentGroup?.trim() || '';
      userProfile.department = studentDept || 'แผนกวิชาช่างยนต์';
    } else if (finalRole === 'teacher' || finalRole === 'pending_teacher') {
      userProfile.department = teacherDept || 'แผนกวิชาสามัญสัมพันธ์ (หมวดภาษาต่างประเทศ)';
      userProfile.teacherCode = teacherCode?.trim() || '';
    }

    // บันทึกโปรไฟล์ลง Firestore /users/{uid}
    await setDoc(doc(db, 'users', user.uid), userProfile);

    // หากเป็น pending_teacher ให้สร้างบันทึกคำขอใน teacher_requests
    if (finalRole === 'pending_teacher') {
      await setDoc(doc(db, 'teacher_requests', user.uid), {
        id: user.uid,
        userId: user.uid,
        name: name.trim(),
        email: email.trim(),
        department: userProfile.department,
        teacherCode: userProfile.teacherCode,
        status: 'pending',
        requestedAt: new Date().toISOString()
      });
      closeModal('modal-auth');
      showToast('ส่งคำขอสิทธิ์ครูผู้สอนแล้ว กรุณารอผู้ดูแลระบบ (Thanapipat161249@gmail.com) อนุมัติ', 'warning');
      navigateTo('view-student-portal');
      return;
    }

    closeModal('modal-auth');
    showToast(`ยินดีต้อนรับ ${name}! ลงทะเบียนสำเร็จ`, 'success');

    if (finalRole === 'admin') {
      navigateTo('view-admin');
    } else if (finalRole === 'teacher') {
      navigateTo('view-teacher', 'tab-overview');
    } else {
      navigateTo('view-student-portal');
    }

  } catch (error) {
    console.error('Registration error:', error);
    let msg = error.message;
    if (error.code === 'auth/operation-not-allowed') {
      msg = 'บริการเข้าสู่ระบบด้วยอีเมลยังไม่ได้เปิดใน Firebase Console กรุณากดปุ่ม "เข้าสู่ระบบด้วย Google" ด้านบน';
    } else if (error.code === 'auth/email-already-in-use') {
      msg = 'อีเมลนี้ถูกใช้งานแล้วในระบบ กรุณาเข้าสู่ระบบ';
    } else if (error.code === 'auth/invalid-email') {
      msg = 'รูปแบบอีเมลไม่ถูกต้อง';
    }
    showToast(msg, 'error');
  }
}

// ฟังก์ชันเข้าสู่ระบบด้วย Google (Google Sign-In)
async function handleGoogleSignIn() {
  try {
    showToast('กำลังเชื่อมต่อ Google Sign-In...', 'info');
    const provider = new GoogleAuthProvider();
    const result = await signInWithPopup(auth, provider);
    const user = result.user;

    const isRootAdmin = user.email && user.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase();

    const userDocRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userDocRef);

    let role = isRootAdmin ? 'admin' : 'student';
    let name = user.displayName || user.email?.split('@')[0] || (isRootAdmin ? 'ผู้ดูแลระบบหลัก' : 'ผู้ใช้งาน Google');

    if (userSnap.exists()) {
      const uData = userSnap.data();
      role = isRootAdmin ? 'admin' : (uData.role || 'student');
      name = uData.name || name;
      if (isRootAdmin && uData.role !== 'admin') {
        await setDoc(userDocRef, { ...uData, role: 'admin' }, { merge: true });
      }
    } else {
      // ผู้ใช้งาน Google ครั้งแรก บันทึกลง Firestore
      await setDoc(userDocRef, {
        uid: user.uid,
        name: name,
        email: user.email,
        role: role,
        createdAt: new Date().toISOString()
      });
    }

    closeModal('modal-auth');
    showToast(`ยินดีต้อนรับ ${name}! เข้าสู่ระบบสำเร็จ`, 'success');

    if (role === 'admin') {
      navigateTo('view-admin');
    } else if (role === 'teacher') {
      navigateTo('view-teacher', 'tab-overview');
    } else {
      navigateTo('view-student-portal');
    }

  } catch (error) {
    console.error('Google Sign-In error:', error);
    if (error.code === 'auth/popup-closed-by-user') {
      showToast('การเข้าสู่ระบบด้วย Google ถูกยกเลิก', 'info');
    } else {
      showToast('เข้าสู่ระบบด้วย Google ไม่สำเร็จ: ' + (error.message || ''), 'error');
    }
  }
}

// ฟังก์ชันเข้าสู่ระบบด้วย Email/Password (Sign In)
async function handleUserSignIn(email, password) {
  if (!email || !password) {
    showToast('กรุณากรอกอีเมลและรหัสผ่าน', 'warning');
    return;
  }

  try {
    showToast('กำลังเข้าสู่ระบบ...', 'info');
    await signInWithEmailAndPassword(auth, email, password);
    closeModal('modal-auth');
    showToast('เข้าสู่ระบบสำเร็จ!', 'success');
  } catch (error) {
    console.error('Sign In error:', error);
    let msg = 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
    if (error.code === 'auth/operation-not-allowed') {
      msg = 'บริการเข้าสู่ระบบด้วยอีเมลยังไม่ได้เปิดใน Firebase Console กรุณาใช้ปุ่ม "เข้าสู่ระบบด้วย Google" ด้านบน';
    } else if (error.code === 'auth/user-not-found') {
      msg = 'ไม่พบบัญชีผู้ใช้นี้ในระบบ';
    } else if (error.code === 'auth/wrong-password') {
      msg = 'รหัสผ่านไม่ถูกต้อง';
    }
    showToast(msg, 'error');
  }
}

// ฟังก์ชันออกจากระบบ (Sign Out)
async function handleUserSignOut() {
  try {
    await firebaseSignOut(auth);
    AppState.currentUser = null;
    updateHeaderUserUI();
    showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
    navigateTo('view-welcome');
  } catch (error) {
    console.error('Sign Out error:', error);
    AppState.currentUser = null;
    updateHeaderUserUI();
    showToast('ออกจากระบบเรียบร้อยแล้ว', 'info');
    navigateTo('view-welcome');
  }
}

// ฟังก์ชันรีเซ็ตรหัสผ่าน (Forgot Password)
async function handleForgotPassword(email) {
  if (!email.trim()) {
    showToast('กรุณาระบุอีเมลที่ใช้ลงทะเบียน', 'warning');
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    showToast(`ส่งลิงก์รีเซ็ตรหัสผ่านไปยัง ${email} แล้ว กรุณาตรวจสอบกล่องจดหมาย`, 'success');
    switchAuthTab('signin');
  } catch (error) {
    console.error('Password reset error:', error);
    showToast(error.message || 'ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านได้', 'error');
  }
}

// ==============================================================================
// 3. FIRESTORE REAL-TIME DATA SYNCHRONIZATION
// ==============================================================================

let unsubscribeExams = null;
let unsubscribeAttempts = null;
let unsubscribePersonal = null;
let unsubscribeBank = null;
let unsubscribeClasses = null;
let unsubscribeClassMembers = null;
let unsubscribeEnrolledClasses = null;
let unsubscribeTeacherRequests = null;
let unsubscribeUsers = null;

function listenToRealtimeData() {
  // ยกเลิก listeners เก่าเพื่อป้องกัน memory leak
  if (unsubscribeExams) unsubscribeExams();
  if (unsubscribeAttempts) unsubscribeAttempts();
  if (unsubscribePersonal) unsubscribePersonal();
  if (unsubscribeBank) unsubscribeBank();
  if (unsubscribeClasses) unsubscribeClasses();
  if (unsubscribeClassMembers) unsubscribeClassMembers();
  if (unsubscribeEnrolledClasses) unsubscribeEnrolledClasses();
  if (unsubscribeTeacherRequests) unsubscribeTeacherRequests();
  if (unsubscribeUsers) unsubscribeUsers();

  const role = AppState.currentUser?.role;

  // 1. ดึงข้อมูลข้อสอบทั้งหมด (Exams)
  const examsRef = collection(db, 'exams');
  unsubscribeExams = onSnapshot(examsRef, async (snapshot) => {
    // หากเป็นครั้งแรกที่เปิดฐานข้อมูลและยังไม่มีข้อสอบเลย ให้ Seed ข้อสอบตัวอย่าง 3 ชุด
    if (snapshot.empty && (role === 'teacher' || role === 'admin')) {
      await seedInitialExamsToFirestore();
      return;
    }

    const loadedExams = [];
    snapshot.forEach(docSnap => {
      loadedExams.push({ id: docSnap.id, ...docSnap.data() });
    });

    if (loadedExams.length > 0) {
      AppState.exams = loadedExams;
    } else {
      AppState.exams = SEED_EXAMS_TH;
    }
    renderFullExamsTable();
    renderOverviewRecentExams();
    renderStudentPortalExams();
    renderOverviewStats();
    if (role === 'admin') renderAdminKPIs();
  }, (err) => {
    console.warn('Exams listener notice:', err);
  });

  // 2. ดึงข้อมูลประวัติการส่งข้อสอบและคลังข้อสอบ (สำหรับครูและแอดมิน)
  if (role === 'teacher' || role === 'admin') {
    const attemptsRef = collection(db, 'attempts');
    unsubscribeAttempts = onSnapshot(attemptsRef, (snapshot) => {
      const loadedAttempts = [];
      snapshot.forEach(docSnap => {
        loadedAttempts.push({ id: docSnap.id, ...docSnap.data() });
      });

      AppState.attempts = loadedAttempts;
      renderOverviewStats();
      renderAnalyticsDashboard();
      if (role === 'admin') renderAdminKPIs();
    }, (err) => {
      console.warn('Attempts listener notice:', err);
    });

    // ดึงข้อมูลคลังข้อสอบ (Question Bank)
    const bankRef = collection(db, 'questionBank');
    unsubscribeBank = onSnapshot(bankRef, async (snapshot) => {
      if (snapshot.empty && (role === 'teacher' || role === 'admin')) {
        await seedInitialBankToFirestore();
        return;
      }

      const loadedBank = [];
      snapshot.forEach(docSnap => {
        loadedBank.push({ id: docSnap.id, ...docSnap.data() });
      });

      AppState.questionBank = loadedBank;
      renderQuestionBankList();
    }, (err) => {
      console.warn('Question bank listener notice:', err);
    });

    // ดึงข้อมูลห้องเรียน (Classes)
    const classesRef = collection(db, 'classes');
    unsubscribeClasses = onSnapshot(classesRef, (snapshot) => {
      const loadedClasses = [];
      snapshot.forEach(docSnap => {
        loadedClasses.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.classes = loadedClasses;
      renderTeacherClasses();
      populateExamBuilderClasses();
      if (role === 'admin') renderAdminKPIs();
    }, (err) => {
      console.warn('Classes listener notice:', err);
    });

    // ดึงข้อมูลคำขอเข้าห้องเรียนจากนักเรียน (Class Members)
    const membersRef = collection(db, 'class_members');
    unsubscribeClassMembers = onSnapshot(membersRef, (snapshot) => {
      const loadedMembers = [];
      snapshot.forEach(docSnap => {
        loadedMembers.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.classMembers = loadedMembers;
      renderTeacherClassRequests();
    }, (err) => {
      console.warn('Class members listener notice:', err);
    });
  }

  // 3. Listener พิเศษสำหรับผู้ดูแลระบบหลัก (Admin)
  if (role === 'admin') {
    // ดึงคำขอสิทธิ์ครูผู้สอน
    const reqRef = collection(db, 'teacher_requests');
    unsubscribeTeacherRequests = onSnapshot(reqRef, (snapshot) => {
      const loadedReqs = [];
      snapshot.forEach(docSnap => {
        loadedReqs.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.teacherRequests = loadedReqs;
      renderAdminTeacherRequests();
      renderAdminKPIs();
    }, (err) => {
      console.warn('Teacher requests listener notice:', err);
    });

    // ดึงรายชื่อผู้ใช้งานทั้งหมดในระบบ
    const usersRef = collection(db, 'users');
    unsubscribeUsers = onSnapshot(usersRef, (snapshot) => {
      const loadedUsers = [];
      snapshot.forEach(docSnap => {
        loadedUsers.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.allUsers = loadedUsers;
      renderAdminUsers();
      renderAdminKPIs();
    }, (err) => {
      console.warn('Users listener notice:', err);
    });
  }

  // 4. ดึงข้อมูลเฉพาะของนักเรียน (Enrolled Classes & Personal Attempts)
  if (AppState.currentUser) {
    const personalQuery = query(
      collection(db, 'attempts'),
      where('studentId', '==', AppState.currentUser.uid)
    );
    unsubscribePersonal = onSnapshot(personalQuery, (snapshot) => {
      const pAttempts = [];
      snapshot.forEach(docSnap => {
        pAttempts.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.personalAttempts = pAttempts;
      renderStudentPersonalHistory();
    }, (err) => {
      console.warn('Personal attempts listener notice:', err);
    });

    // ดึงห้องเรียนที่นักเรียนคนนี้ขอเข้าหรือเป็นสมาชิกอยู่
    const studentClassesQuery = query(
      collection(db, 'class_members'),
      where('studentId', '==', AppState.currentUser.uid)
    );
    unsubscribeEnrolledClasses = onSnapshot(studentClassesQuery, (snapshot) => {
      const enrolled = [];
      snapshot.forEach(docSnap => {
        enrolled.push({ id: docSnap.id, ...docSnap.data() });
      });
      AppState.enrolledClasses = enrolled;
      renderStudentEnrolledClasses();
      renderStudentPortalExams();
    }, (err) => {
      console.warn('Student enrolled classes notice:', err);
    });
  }
}


// เติมข้อมูลเริ่มต้นลง Firestore เมื่อฐานข้อมูลยังว่างเปล่า
async function seedInitialExamsToFirestore() {
  try {
    for (const exam of SEED_EXAMS_TH) {
      await setDoc(doc(db, 'exams', exam.id), exam);
    }
    console.log('Seeded initial exams to Firestore.');
  } catch (e) {
    console.warn('Failed to seed initial exams:', e);
  }
}

async function seedInitialBankToFirestore() {
  try {
    for (const q of SEED_QUESTION_BANK_TH) {
      await setDoc(doc(db, 'questionBank', q.id), q);
    }
  } catch (e) {
    console.warn('Failed to seed question bank:', e);
  }
}

// ==============================================================================
// 4. การนำทางและสลับหน้าจอ (SPA VIEW NAVIGATION & RBAC GUARD)
// ==============================================================================

function navigateTo(viewId, teacherSubTab = null) {
  // ตรวจสอบสิทธิ์ (RBAC Guard) สำหรับ Admin Dashboard
  if (viewId === 'view-admin') {
    if (!AppState.currentUser) {
      showToast('กรุณาเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบหลัก', 'warning');
      openAuthModal('signin');
      return;
    }
    if (AppState.currentUser.role !== 'admin') {
      showToast('สงวนสิทธิ์เฉพาะผู้ดูแลระบบหลัก (Root Administrator: Thanapipat161249@gmail.com) เท่านั้น', 'error');
      navigateTo('view-student-portal');
      return;
    }
    renderAdminDashboard();
  }

  // ตรวจสอบสิทธิ์ (RBAC Guard): ป้องกันนักเรียนเข้าถึงแดชบอร์ดหรือหน้าสร้างข้อสอบของครู
  if (viewId === 'view-teacher' || viewId === 'view-exam-editor') {
    if (!AppState.currentUser) {
      showToast('กรุณาเข้าสู่ระบบด้วยบัญชีครูผู้สอนเพื่อเข้าใช้งานส่วนนี้', 'warning');
      openAuthModal('signin');
      return;
    }
    if (AppState.currentUser.role === 'pending_teacher') {
      showToast('คำขอเป็นครูผู้สอนของคุณอยู่ระหว่างรอการอนุมัติจากผู้ดูแลระบบหลัก (Thanapipat161249@gmail.com)', 'warning');
      navigateTo('view-student-portal');
      return;
    }
    if (AppState.currentUser.role !== 'teacher' && AppState.currentUser.role !== 'admin') {
      showToast('สงวนสิทธิ์เฉพาะบัญชีครูผู้สอนเท่านั้น บัญชีนักเรียนไม่สามารถเข้าใช้งานได้', 'error');
      navigateTo('view-student-portal');
      return;
    }
  }

  // หากกำลังทำข้อสอบแล้วกดออกจากหน้า ให้หยุดเวลา
  if (AppState.currentView === 'view-exam-session' && viewId !== 'view-exam-session') {
    if (AppState.examTimerInterval) {
      clearInterval(AppState.examTimerInterval);
      AppState.examTimerInterval = null;
    }
  }

  AppState.currentView = viewId;

  // ปิดทุกหน้าแล้วเปิดเฉพาะหน้าที่ต้องการ
  document.querySelectorAll('.view-section').forEach(sec => {
    sec.classList.remove('active');
  });

  const targetSection = document.getElementById(viewId);
  if (targetSection) {
    targetSection.classList.add('active');
  }

  // หากเป็นหน้าแดชบอร์ดครู ให้เปิดแท็บย่อยที่กำหนด
  if (viewId === 'view-teacher') {
    if (teacherSubTab) {
      switchTeacherTab(teacherSubTab);
    } else {
      switchTeacherTab(AppState.activeTeacherTab || 'tab-overview');
    }
  }

  // อัปเดตรายการข้อสอบในพอร์ทัลนักเรียน
  if (viewId === 'view-student-portal') {
    renderStudentPortalExams();
    renderStudentPersonalHistory();
    renderStudentEnrolledClasses();
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function switchTeacherTab(tabId) {
  AppState.activeTeacherTab = tabId;

  document.querySelectorAll('.sidebar-nav .nav-item').forEach(item => {
    if (item.getAttribute('data-tab') === tabId) {
      item.classList.add('active');
    } else {
      item.classList.remove('active');
    }
  });

  document.querySelectorAll('.teacher-tab-content').forEach(tab => {
    tab.style.display = 'none';
  });

  const activeTabContent = document.getElementById(tabId);
  if (activeTabContent) {
    activeTabContent.style.display = 'block';
  }

  if (tabId === 'tab-overview') {
    renderOverviewStats();
    renderOverviewRecentExams();
  } else if (tabId === 'tab-classes') {
    renderTeacherClasses();
    renderTeacherClassRequests();
  } else if (tabId === 'tab-exams') {
    renderFullExamsTable();
  } else if (tabId === 'tab-bank') {
    renderQuestionBankList();
  } else if (tabId === 'tab-analytics') {
    renderAnalyticsDashboard();
  }
}

// ==============================================================================
// 5. แดชบอร์ดคุณครู (TEACHER DASHBOARD)
// ==============================================================================

function renderOverviewStats() {
  const exams = AppState.exams;
  const attempts = AppState.attempts;

  const studentNames = new Set(attempts.map(a => a.studentName.trim().toLowerCase()));

  let avgScore = 0;
  if (attempts.length > 0) {
    const totalPercent = attempts.reduce((acc, curr) => acc + (curr.percentage || 0), 0);
    avgScore = Math.round(totalPercent / attempts.length);
  }

  const statExams = document.getElementById('stat-total-exams');
  const statStudents = document.getElementById('stat-total-students');
  const statAttempts = document.getElementById('stat-total-attempts');
  const statAvg = document.getElementById('stat-average-score');

  if (statExams) statExams.textContent = exams.length;
  if (statStudents) statStudents.textContent = studentNames.size;
  if (statAttempts) statAttempts.textContent = attempts.length;
  if (statAvg) statAvg.textContent = `${avgScore}%`;
}

function renderOverviewRecentExams() {
  const exams = AppState.exams;
  const attempts = AppState.attempts;
  const tbody = document.getElementById('overview-exams-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const recent = [...exams].slice(0, 5);

  if (recent.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--text-muted); padding: 2rem;">ยังไม่มีข้อสอบในระบบ คลิก "+ สร้างข้อสอบใหม่" เพื่อเริ่มสร้างข้อสอบ</td></tr>`;
    return;
  }

  recent.forEach(exam => {
    const examAttempts = attempts.filter(a => a.examId === exam.id).length;
    const tr = document.createElement('tr');

    const statusBadgeClass = exam.status === 'published' ? 'badge-published' : exam.status === 'draft' ? 'badge-draft' : 'badge-closed';
    const statusLabel = exam.status === 'published' ? 'เผยแพร่แล้ว' : exam.status === 'draft' ? 'ฉบับร่าง' : 'ปิดรับการสอบ';

    tr.innerHTML = `
      <td><strong>${escapeHtml(exam.title)}</strong></td>
      <td><span class="badge badge-topic">${escapeHtml(translateTopic(exam.topic))}</span></td>
      <td><span class="exam-code-tag">${escapeHtml(exam.accessCode)}</span></td>
      <td>${exam.questions ? exam.questions.length : 0} ข้อ</td>
      <td><strong>${examAttempts}</strong> คน</td>
      <td><span class="badge ${statusBadgeClass}">${statusLabel}</span></td>
      <td>
        <div class="action-buttons-group">
          <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.previewExamDetails('${exam.id}')" title="ดูตัวอย่าง">ตัวอย่าง</button>
          <button class="btn btn-primary btn-sm" onclick="window.EXAMFORGE.startEditingExam('${exam.id}')" title="แก้ไข">แก้ไข</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function renderFullExamsTable() {
  const exams = AppState.exams;
  const attempts = AppState.attempts;
  const tbody = document.getElementById('full-exams-tbody');
  const emptyState = document.getElementById('exams-empty-state');
  if (!tbody) return;

  const searchEl = document.getElementById('filter-exam-search');
  const statusEl = document.getElementById('filter-exam-status');
  const topicEl = document.getElementById('filter-exam-topic');

  const searchQuery = (searchEl?.value || '').toLowerCase().trim();
  const statusFilter = statusEl?.value || 'all';
  const topicFilter = topicEl?.value || 'all';

  const filtered = exams.filter(exam => {
    const matchSearch = (exam.title || '').toLowerCase().includes(searchQuery) || 
                        (exam.topic || '').toLowerCase().includes(searchQuery) ||
                        (exam.accessCode || '').toLowerCase().includes(searchQuery);
    const matchStatus = statusFilter === 'all' || exam.status === statusFilter;
    const matchTopic = topicFilter === 'all' || exam.topic === topicFilter;
    return matchSearch && matchStatus && matchTopic;
  });

  tbody.innerHTML = '';

  if (filtered.length === 0) {
    if (emptyState) emptyState.style.display = 'block';
    return;
  }
  if (emptyState) emptyState.style.display = 'none';

  filtered.forEach(exam => {
    const examAttempts = attempts.filter(a => a.examId === exam.id).length;
    const statusBadgeClass = exam.status === 'published' ? 'badge-published' : exam.status === 'draft' ? 'badge-draft' : 'badge-closed';
    const statusLabel = exam.status === 'published' ? 'เผยแพร่แล้ว' : exam.status === 'draft' ? 'ฉบับร่าง' : 'ปิดรับ';
    const toggleStatusBtnLabel = exam.status === 'published' ? 'ปิดรับสอบ' : 'เปิดเผยแพร่';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <strong>${escapeHtml(exam.title)}</strong>
        <div style="font-size: 0.78rem; color: var(--text-muted); max-width: 320px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">
          ${escapeHtml(exam.description || 'ไม่มีคำอธิบาย')}
        </div>
      </td>
      <td><span class="badge badge-topic">${escapeHtml(translateTopic(exam.topic))}</span></td>
      <td><span class="exam-code-tag">${escapeHtml(exam.accessCode)}</span></td>
      <td>${exam.durationMinutes} นาที</td>
      <td>${exam.questions ? exam.questions.length : 0} ข้อ</td>
      <td><strong>${examAttempts}</strong> คน</td>
      <td><span class="badge ${statusBadgeClass}">${statusLabel}</span></td>
      <td>
        <div class="action-buttons-group">
          <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.previewExamDetails('${exam.id}')">ดู</button>
          <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.startEditingExam('${exam.id}')">แก้ไข</button>
          <button class="btn btn-outline-light btn-sm" style="color: var(--navy-dark); border-color: var(--border-color);" onclick="window.EXAMFORGE.toggleExamStatus('${exam.id}')">${toggleStatusBtnLabel}</button>
          <button class="btn btn-danger btn-sm" onclick="window.EXAMFORGE.promptDeleteExam('${exam.id}')" title="ลบ">🗑️</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function toggleExamStatus(examId) {
  const exam = AppState.exams.find(e => e.id === examId);
  if (!exam) return;

  const newStatus = exam.status === 'published' ? 'closed' : 'published';

  try {
    await updateDoc(doc(db, 'exams', examId), { status: newStatus });
    showToast(`เปลี่ยนสถานะข้อสอบเป็น ${newStatus === 'published' ? 'เผยแพร่แล้ว' : 'ปิดรับการสอบ'}`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exams/${examId}`);
  }
}

function promptDeleteExam(examId) {
  const exam = AppState.exams.find(e => e.id === examId);
  if (!exam) return;

  AppState.deleteTargetExamId = examId;
  const nameEl = document.getElementById('delete-modal-exam-name');
  if (nameEl) nameEl.textContent = `"${exam.title}"`;
  openModal('modal-delete-confirm');
}

async function executeDeleteExam() {
  if (!AppState.deleteTargetExamId) return;

  try {
    await deleteDoc(doc(db, 'exams', AppState.deleteTargetExamId));
    AppState.deleteTargetExamId = null;
    closeModal('modal-delete-confirm');
    showToast('ลบชุดข้อสอบออกจาก Cloud Firestore เรียบร้อยแล้ว', 'info');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `exams/${AppState.deleteTargetExamId}`);
  }
}

function previewExamDetails(examId) {
  const exam = AppState.exams.find(e => e.id === examId);
  if (!exam) return;

  const statusLabel = exam.status === 'published' ? 'เผยแพร่แล้ว' : exam.status === 'draft' ? 'ฉบับร่าง' : 'ปิดรับ';
  document.getElementById('preview-modal-title').textContent = exam.title;
  document.getElementById('preview-modal-subtitle').textContent = 
    `หมวดหมู่: ${translateTopic(exam.topic)} • รหัส: ${exam.accessCode} • เวลา: ${exam.durationMinutes} นาที • สถานะ: ${statusLabel}`;

  const container = document.getElementById('preview-modal-body');
  container.innerHTML = '';

  if (!exam.questions || exam.questions.length === 0) {
    container.innerHTML = '<p class="empty-state">ยังไม่มีคำถามในชุดข้อสอบนี้</p>';
  } else {
    exam.questions.forEach((q, idx) => {
      const qDiv = document.createElement('div');
      qDiv.className = 'card';
      qDiv.style.marginBottom = '1rem';

      const optionsHtml = q.options.map((opt, oIdx) => {
        const isCorrect = oIdx === q.correctAnswer;
        return `
          <div style="padding: 0.45rem 0.75rem; border-radius: var(--radius-sm); margin-bottom: 0.35rem; font-size: 0.88rem; background: ${isCorrect ? 'var(--success-bg)' : '#f8fafc'}; border: 1px solid ${isCorrect ? 'var(--success-border)' : 'var(--border-color)'}; color: ${isCorrect ? 'var(--success-text)' : 'inherit'};">
            <strong>${String.fromCharCode(65 + oIdx)}.</strong> ${escapeHtml(opt)} ${isCorrect ? '✓ (เฉลยข้อถูก)' : ''}
          </div>
        `;
      }).join('');

      qDiv.innerHTML = `
        <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem;">
          <span class="question-number-badge">ข้อที่ ${idx + 1} (${q.points || 10} คะแนน)</span>
          <span class="badge badge-topic">${escapeHtml(translateTopic(q.topic || exam.topic))}</span>
        </div>
        <p style="font-weight: 600; color: var(--navy-dark); margin-bottom: 0.75rem;">${escapeHtml(q.text)}</p>
        <div style="margin-bottom: 0.5rem;">${optionsHtml}</div>
        ${q.explanation ? `<div class="explanation-box"><strong>คำอธิบายเฉลย:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
      `;
      container.appendChild(qDiv);
    });
  }

  openModal('modal-preview-exam');
}

// ==============================================================================
// 6. ระบบสร้างและแก้ไขชุดข้อสอบ (EXAM BUILDER)
// ==============================================================================

function startNewExamCreation() {
  AppState.editingExamId = null;
  document.getElementById('editor-title').textContent = 'สร้างชุดข้อสอบใหม่ (Create Exam)';
  document.getElementById('editor-exam-id').value = '';
  document.getElementById('exam-title-input').value = '';
  document.getElementById('exam-desc-input').value = '';
  document.getElementById('exam-topic-select').value = 'Grammar';
  document.getElementById('exam-duration-input').value = 15;
  document.getElementById('exam-code-input').value = generateUniqueExamCode();
  document.getElementById('exam-visibility-select').value = 'immediate';
  document.getElementById('exam-status-select').value = 'published';
  populateExamBuilderClasses('all');

  const container = document.getElementById('questions-builder-list');
  container.innerHTML = '';
  addQuestionToEditorForm();
  updateExamBuilderSummary();

  navigateTo('view-exam-editor');
}

function startEditingExam(examId) {
  const exam = AppState.exams.find(e => e.id === examId);
  if (!exam) return;

  AppState.editingExamId = examId;
  document.getElementById('editor-title').textContent = `แก้ไขชุดข้อสอบ: ${exam.title}`;
  document.getElementById('editor-exam-id').value = exam.id;
  document.getElementById('exam-title-input').value = exam.title;
  document.getElementById('exam-desc-input').value = exam.description || '';
  document.getElementById('exam-topic-select').value = exam.topic || 'Grammar';
  document.getElementById('exam-duration-input').value = exam.durationMinutes || 15;
  document.getElementById('exam-code-input').value = exam.accessCode || '';
  document.getElementById('exam-visibility-select').value = exam.visibility || 'immediate';
  document.getElementById('exam-status-select').value = exam.status || 'published';

  const assignedId = (exam.assignedClassIds && exam.assignedClassIds.length > 0) ? exam.assignedClassIds[0] : 'all';
  populateExamBuilderClasses(assignedId);

  const container = document.getElementById('questions-builder-list');
  container.innerHTML = '';

  if (exam.questions && exam.questions.length > 0) {
    exam.questions.forEach((q, idx) => {
      addQuestionToEditorForm(q, idx + 1);
    });
  } else {
    addQuestionToEditorForm();
  }
  updateExamBuilderSummary();

  navigateTo('view-exam-editor');
}

function generateUniqueExamCode() {
  const prefix = 'ENG';
  const randomNum = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${randomNum}`;
}

function addQuestionToEditorForm(questionData = null, displayNum = null) {
  const container = document.getElementById('questions-builder-list');
  const questionIndex = container.children.length;
  const qNum = displayNum || (questionIndex + 1);

  const card = document.createElement('div');
  card.className = 'question-card';
  card.dataset.index = questionIndex;

  const defaultTopic = document.getElementById('exam-topic-select').value || 'Grammar';
  const qText = questionData ? questionData.text : '';
  const qTopic = questionData ? questionData.topic : defaultTopic;
  const qPoints = questionData ? questionData.points : 10;
  const qExplanation = questionData ? questionData.explanation || '' : '';
  const qCorrect = questionData && typeof questionData.correctAnswer === 'number' ? questionData.correctAnswer : 0;
  const qOptions = questionData && questionData.options ? questionData.options : ['', '', '', ''];

  const radioGroupName = `correct-answer-group-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  card.innerHTML = `
    <div class="question-card-header">
      <span class="question-number-badge">ข้อที่ <span class="q-display-number">${qNum}</span></span>
      <button type="button" class="btn btn-danger btn-sm btn-remove-q" onclick="window.EXAMFORGE.removeQuestionFromBuilder(this)">
        ลบคำถามข้อนี้
      </button>
    </div>

    <div class="form-grid" style="margin-bottom: 0.75rem;">
      <div class="form-group full-width">
        <label>ข้อความคำถาม (Question Text) *</label>
        <textarea class="q-input-text" rows="2" placeholder="เช่น Choose the sentence with correct subject-verb agreement..." required>${escapeHtml(qText)}</textarea>
      </div>

      <div class="form-group">
        <label>หมวดหมู่ทักษะ</label>
        <select class="q-input-topic">
          <option value="Vocabulary" ${qTopic === 'Vocabulary' ? 'selected' : ''}>คำศัพท์ (Vocabulary)</option>
          <option value="Grammar" ${qTopic === 'Grammar' ? 'selected' : ''}>ไวยากรณ์ (Grammar)</option>
          <option value="Tenses" ${qTopic === 'Tenses' ? 'selected' : ''}>กาลเวลา (Tenses)</option>
          <option value="Reading" ${qTopic === 'Reading' ? 'selected' : ''}>การอ่าน (Reading)</option>
        </select>
      </div>

      <div class="form-group">
        <label>คะแนนข้อนี้</label>
        <input type="number" class="q-input-points" value="${qPoints}" min="1" max="100" />
      </div>
    </div>

    <div style="margin-bottom: 0.75rem;">
      <label style="font-weight: 600; font-size: 0.88rem; display: block; margin-bottom: 0.4rem;">
        ตัวเลือกคำตอบ 4 ข้อ (คลิกเลือกปุ่มวงกลมหน้ารหัสที่ต้องการเฉลยว่าถูกต้อง) *
      </label>
      <div class="options-builder-grid">
        <div class="option-builder-row">
          <input type="radio" name="${radioGroupName}" value="0" ${qCorrect === 0 ? 'checked' : ''} />
          <span class="option-label">A</span>
          <input type="text" class="q-opt-0" placeholder="ข้อความตัวเลือก A..." value="${escapeHtml(qOptions[0] || '')}" required />
        </div>
        <div class="option-builder-row">
          <input type="radio" name="${radioGroupName}" value="1" ${qCorrect === 1 ? 'checked' : ''} />
          <span class="option-label">B</span>
          <input type="text" class="q-opt-1" placeholder="ข้อความตัวเลือก B..." value="${escapeHtml(qOptions[1] || '')}" required />
        </div>
        <div class="option-builder-row">
          <input type="radio" name="${radioGroupName}" value="2" ${qCorrect === 2 ? 'checked' : ''} />
          <span class="option-label">C</span>
          <input type="text" class="q-opt-2" placeholder="ข้อความตัวเลือก C..." value="${escapeHtml(qOptions[2] || '')}" required />
        </div>
        <div class="option-builder-row">
          <input type="radio" name="${radioGroupName}" value="3" ${qCorrect === 3 ? 'checked' : ''} />
          <span class="option-label">D</span>
          <input type="text" class="q-opt-3" placeholder="ข้อความตัวเลือก D..." value="${escapeHtml(qOptions[3] || '')}" required />
        </div>
      </div>
    </div>

    <div class="form-group full-width">
      <label>คำอธิบายเฉลย (Explanation - สำหรับให้นักเรียนดูหลังสอบเสร็จ)</label>
      <textarea class="q-input-explanation" rows="2" placeholder="อธิบายเหตุผลของคำตอบที่ถูกต้องตามหลักภาษา...">${escapeHtml(qExplanation)}</textarea>
    </div>
  `;

  container.appendChild(card);
  const ptsInput = card.querySelector('.q-input-points');
  ptsInput?.addEventListener('input', updateExamBuilderSummary);
  renumberBuilderQuestions();
  updateExamBuilderSummary();
}

function removeQuestionFromBuilder(btn) {
  const container = document.getElementById('questions-builder-list');
  if (container.children.length <= 1) {
    showToast('ชุดข้อสอบต้องมีคำถามอย่างน้อย 1 ข้อ', 'warning');
    return;
  }
  const card = btn.closest('.question-card');
  if (card) {
    card.remove();
    renumberBuilderQuestions();
    updateExamBuilderSummary();
  }
}

function renumberBuilderQuestions() {
  const container = document.getElementById('questions-builder-list');
  const cards = container.querySelectorAll('.question-card');
  cards.forEach((card, index) => {
    const numSpan = card.querySelector('.q-display-number');
    if (numSpan) numSpan.textContent = index + 1;
  });
}

function updateExamBuilderSummary() {
  const container = document.getElementById('questions-builder-list');
  if (!container) return;
  const cards = container.querySelectorAll('.question-card');
  let totalPoints = 0;
  cards.forEach(card => {
    const val = parseInt(card.querySelector('.q-input-points')?.value || '10', 10);
    totalPoints += isNaN(val) ? 0 : val;
  });
  const countEl = document.getElementById('editor-total-questions');
  const pointsEl = document.getElementById('editor-total-points');
  if (countEl) countEl.textContent = cards.length;
  if (pointsEl) pointsEl.textContent = totalPoints;
}

async function handleSaveExam(forcedStatus = null) {
  const title = document.getElementById('exam-title-input').value.trim();
  const description = document.getElementById('exam-desc-input').value.trim();
  const topic = document.getElementById('exam-topic-select').value;
  const duration = parseInt(document.getElementById('exam-duration-input').value, 10);
  const accessCode = document.getElementById('exam-code-input').value.trim().toUpperCase();
  const visibility = document.getElementById('exam-visibility-select').value;
  let status = forcedStatus || document.getElementById('exam-status-select').value;

  if (!title) {
    showToast('กรุณาระบุชื่อชุดข้อสอบ', 'error');
    return;
  }
  if (!accessCode) {
    showToast('กรุณาระบุรหัสเข้าสอบ (Access Code)', 'error');
    return;
  }
  if (isNaN(duration) || duration <= 0) {
    showToast('เวลาในการทำข้อสอบต้องมีอย่างน้อย 1 นาที', 'error');
    return;
  }

  // ตรวจสอบรหัสเข้าสอบไม่ให้ซ้ำกับชุดอื่น
  const codeConflict = AppState.exams.find(e => e.accessCode.toUpperCase() === accessCode && e.id !== AppState.editingExamId);
  if (codeConflict) {
    showToast(`รหัสเข้าสอบ "${accessCode}" ถูกใช้ไปแล้วในข้อสอบชุดอื่น กรุณากำหนดรหัสใหม่`, 'error');
    return;
  }

  const questionCards = document.querySelectorAll('#questions-builder-list .question-card');
  if (questionCards.length === 0) {
    showToast('กรุณาเพิ่มคำถามอย่างน้อย 1 ข้อลงในชุดข้อสอบ', 'error');
    return;
  }

  const collectedQuestions = [];
  for (let i = 0; i < questionCards.length; i++) {
    const card = questionCards[i];
    const qNum = i + 1;
    const text = card.querySelector('.q-input-text').value.trim();
    const qTopic = card.querySelector('.q-input-topic').value;
    const points = parseInt(card.querySelector('.q-input-points').value, 10) || 10;
    const explanation = card.querySelector('.q-input-explanation').value.trim();

    const opt0 = card.querySelector('.q-opt-0').value.trim();
    const opt1 = card.querySelector('.q-opt-1').value.trim();
    const opt2 = card.querySelector('.q-opt-2').value.trim();
    const opt3 = card.querySelector('.q-opt-3').value.trim();

    if (!text) {
      showToast(`ข้อที่ #${qNum} ยังไม่ได้กรอกข้อความคำถาม`, 'error');
      return;
    }
    if (!opt0 || !opt1 || !opt2 || !opt3) {
      showToast(`ข้อที่ #${qNum} ต้องกรอกตัวเลือกให้ครบทั้ง 4 ตัวเลือก (A, B, C, D)`, 'error');
      return;
    }

    const checkedRadio = card.querySelector('input[type="radio"]:checked');
    if (!checkedRadio) {
      showToast(`ข้อที่ #${qNum} ต้องคลิกเลือกเฉลยข้อที่ถูกต้องอย่างน้อย 1 ข้อ`, 'error');
      return;
    }
    const correctAnswerIndex = parseInt(checkedRadio.value, 10);

    collectedQuestions.push({
      id: `q-${Date.now()}-${i}`,
      text: text,
      topic: qTopic,
      points: points,
      options: [opt0, opt1, opt2, opt3],
      correctAnswer: correctAnswerIndex,
      explanation: explanation
    });
  }

  const assignedClassVal = document.getElementById('exam-assigned-classes-select')?.value || 'all';
  const assignedClassObj = assignedClassVal !== 'all' ? AppState.classes.find(c => c.id === assignedClassVal) : null;

  const examId = AppState.editingExamId || `exam-${Date.now()}`;
  const examRecord = {
    id: examId,
    title: title,
    description: description,
    topic: topic,
    durationMinutes: duration,
    accessCode: accessCode,
    assignedClassIds: assignedClassVal === 'all' ? [] : [assignedClassVal],
    assignedClassName: assignedClassObj ? `${assignedClassObj.name} (${assignedClassObj.gradeGroup})` : 'ทุกห้องเรียน',
    visibility: visibility,
    status: status,
    teacherId: AppState.currentUser?.uid || 'anonymous-teacher',
    teacherName: AppState.currentUser?.name || 'ครูผู้สอน',
    createdAt: new Date().toISOString(),
    questions: collectedQuestions
  };

  try {
    showToast('กำลังบันทึกลง Cloud Firestore...', 'info');
    await setDoc(doc(db, 'exams', examId), examRecord);
    AppState.editingExamId = null;
    showToast(`บันทึกข้อสอบ "${title}" สำเร็จ ข้อมูลซิงค์ออนไลน์แล้ว!`, 'success');
    navigateTo('view-teacher', 'tab-exams');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `exams/${examId}`);
  }
}

// ==============================================================================
// 7. การจัดการคลังข้อสอบ (QUESTION BANK)
// ==============================================================================

function renderQuestionBankList() {
  const bank = AppState.questionBank;
  const container = document.getElementById('bank-questions-list');
  const emptyState = document.getElementById('bank-empty-state');
  if (!container) return;

  const searchEl = document.getElementById('bank-search-input');
  const topicEl = document.getElementById('bank-topic-filter');

  const searchQuery = (searchEl?.value || '').toLowerCase().trim();
  const topicFilter = topicEl?.value || 'all';

  const filtered = bank.filter(item => {
    const matchSearch = (item.text || '').toLowerCase().includes(searchQuery);
    const matchTopic = topicFilter === 'all' || item.topic === topicFilter;
    return matchSearch && matchTopic;
  });

  container.innerHTML = '';

  if (filtered.length === 0) {
    if (emptyState) emptyState.style.display = 'block';
    return;
  }
  if (emptyState) emptyState.style.display = 'none';

  filtered.forEach(item => {
    const card = document.createElement('div');
    card.className = 'bank-item-card';

    const optionsHtml = item.options.map((opt, idx) => {
      const isCorrect = idx === item.correctAnswer;
      return `
        <span style="font-size: 0.85rem; padding: 0.2rem 0.6rem; border-radius: var(--radius-sm); border: 1px solid ${isCorrect ? 'var(--success-border)' : 'var(--border-color)'}; background: ${isCorrect ? 'var(--success-bg)' : '#f8fafc'}; color: ${isCorrect ? 'var(--success-text)' : 'inherit'};">
          ${String.fromCharCode(65 + idx)}: ${escapeHtml(opt)} ${isCorrect ? '✓ (เฉลย)' : ''}
        </span>
      `;
    }).join(' ');

    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.5rem;">
        <span class="badge badge-topic">${escapeHtml(translateTopic(item.topic))}</span>
        <div style="display: flex; gap: 0.5rem;">
          <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.editBankQuestionItem('${item.id}')">แก้ไข</button>
          <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.useBankItemInNewExam('${item.id}')">+ สร้างข้อสอบด้วยข้อนี้</button>
          <button class="btn btn-danger btn-sm" onclick="window.EXAMFORGE.deleteBankQuestionItem('${item.id}')">🗑️</button>
        </div>
      </div>
      <p style="font-weight: 600; color: var(--navy-dark); margin-bottom: 0.75rem;">${escapeHtml(item.text)}</p>
      <div style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.5rem;">${optionsHtml}</div>
      ${item.explanation ? `<p style="font-size: 0.82rem; color: var(--text-muted); margin: 0;"><strong>เหตุผลเฉลย:</strong> ${escapeHtml(item.explanation)}</p>` : ''}
    `;

    container.appendChild(card);
  });
}

function openAddBankItemModal() {
  document.getElementById('modal-bank-title').textContent = 'เพิ่มคำถามใหม่ลงในคลัง';
  document.getElementById('bank-item-id').value = '';
  document.getElementById('bank-question-text').value = '';
  document.getElementById('bank-topic-select').value = 'Grammar';
  document.getElementById('bank-points-input').value = 10;
  document.getElementById('bank-opt-0').value = '';
  document.getElementById('bank-opt-1').value = '';
  document.getElementById('bank-opt-2').value = '';
  document.getElementById('bank-opt-3').value = '';
  document.querySelector('input[name="bank-correct-choice"][value="0"]').checked = true;
  document.getElementById('bank-explanation-input').value = '';

  openModal('modal-bank-item');
}

function editBankQuestionItem(bankId) {
  const item = AppState.questionBank.find(b => b.id === bankId);
  if (!item) return;

  document.getElementById('modal-bank-title').textContent = 'แก้ไขคำถามในคลังข้อสอบ';
  document.getElementById('bank-item-id').value = item.id;
  document.getElementById('bank-question-text').value = item.text;
  document.getElementById('bank-topic-select').value = item.topic || 'Grammar';
  document.getElementById('bank-points-input').value = item.points || 10;
  document.getElementById('bank-opt-0').value = item.options[0] || '';
  document.getElementById('bank-opt-1').value = item.options[1] || '';
  document.getElementById('bank-opt-2').value = item.options[2] || '';
  document.getElementById('bank-opt-3').value = item.options[3] || '';

  const targetRadio = document.querySelector(`input[name="bank-correct-choice"][value="${item.correctAnswer}"]`);
  if (targetRadio) targetRadio.checked = true;

  document.getElementById('bank-explanation-input').value = item.explanation || '';

  openModal('modal-bank-item');
}

async function saveBankItemFromModal() {
  const bankId = document.getElementById('bank-item-id').value || `qb-${Date.now()}`;
  const text = document.getElementById('bank-question-text').value.trim();
  const topic = document.getElementById('bank-topic-select').value;
  const points = parseInt(document.getElementById('bank-points-input').value, 10) || 10;
  const opt0 = document.getElementById('bank-opt-0').value.trim();
  const opt1 = document.getElementById('bank-opt-1').value.trim();
  const opt2 = document.getElementById('bank-opt-2').value.trim();
  const opt3 = document.getElementById('bank-opt-3').value.trim();
  const explanation = document.getElementById('bank-explanation-input').value.trim();

  if (!text) {
    showToast('กรุณากรอกข้อความคำถาม', 'error');
    return;
  }
  if (!opt0 || !opt1 || !opt2 || !opt3) {
    showToast('กรุณากรอกตัวเลือกคำตอบให้ครบ 4 ข้อ', 'error');
    return;
  }

  const checkedRadio = document.querySelector('input[name="bank-correct-choice"]:checked');
  const correctAnswer = checkedRadio ? parseInt(checkedRadio.value, 10) : 0;

  const itemData = {
    id: bankId,
    text,
    topic,
    points,
    options: [opt0, opt1, opt2, opt3],
    correctAnswer,
    explanation,
    teacherId: AppState.currentUser?.uid || 'teacher',
    createdAt: new Date().toISOString()
  };

  try {
    await setDoc(doc(db, 'questionBank', bankId), itemData);
    closeModal('modal-bank-item');
    showToast('บันทึกคำถามลงในคลังข้อสอบสำเร็จ!', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `questionBank/${bankId}`);
  }
}

async function deleteBankQuestionItem(bankId) {
  try {
    await deleteDoc(doc(db, 'questionBank', bankId));
    showToast('ลบคำถามออกจากคลังแล้ว', 'info');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `questionBank/${bankId}`);
  }
}

function useBankItemInNewExam(bankId) {
  const item = AppState.questionBank.find(b => b.id === bankId);
  if (!item) return;

  startNewExamCreation();
  const container = document.getElementById('questions-builder-list');
  container.innerHTML = '';
  addQuestionToEditorForm(item);
  document.getElementById('exam-topic-select').value = item.topic;
  showToast('นำคำถามจากคลังเข้าสู่ฟอร์มสร้างข้อสอบแล้ว', 'info');
}

function openImportBankModal() {
  const bank = AppState.questionBank;
  const container = document.getElementById('import-bank-list');
  container.innerHTML = '';

  if (bank.length === 0) {
    container.innerHTML = '<p class="empty-state">ไม่มีคำถามในคลัง</p>';
  } else {
    bank.forEach(item => {
      const itemDiv = document.createElement('div');
      itemDiv.className = 'card';
      itemDiv.style.cursor = 'pointer';
      itemDiv.style.padding = '0.85rem';
      itemDiv.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.35rem;">
          <span class="badge badge-topic">${escapeHtml(translateTopic(item.topic))}</span>
          <button type="button" class="btn btn-primary btn-sm">+ นำเข้าข้อนี้</button>
        </div>
        <p style="font-weight: 500; font-size: 0.9rem; color: var(--navy-dark); margin: 0;">${escapeHtml(item.text)}</p>
      `;
      itemDiv.onclick = () => {
        addQuestionToEditorForm(item);
        showToast('เพิ่มคำถามลงในชุดข้อสอบแล้ว!', 'success');
        closeModal('modal-import-bank');
      };
      container.appendChild(itemDiv);
    });
  }

  openModal('modal-import-bank');
}

// ==============================================================================
// 8. พอร์ทัลนักเรียน & ประวัติการสอบ (STUDENT PORTAL & TEST HISTORY)
// ==============================================================================

function renderStudentPortalExams() {
  const exams = AppState.exams || [];
  const searchQuery = (document.getElementById('student-exam-search')?.value || '').toLowerCase().trim();
  const topicFilter = document.getElementById('student-exam-topic-filter')?.value || 'all';

  const approvedClassIds = new Set(
    (AppState.enrolledClasses || [])
      .filter(m => m.status === 'approved')
      .map(m => m.classId)
  );
  const userRole = AppState.currentUser?.role;
  const canSeeAllClasses = userRole === 'teacher' || userRole === 'admin';

  const publishedExams = exams.filter(e => {
    if (e.status !== 'published') return false;
    const assigned = Array.isArray(e.assignedClassIds) ? e.assignedClassIds : [];
    const classAllowed = assigned.length === 0 || canSeeAllClasses || assigned.some(cid => approvedClassIds.has(cid));
    if (!classAllowed) return false;

    const matchSearch = !searchQuery ||
      (e.title || '').toLowerCase().includes(searchQuery) ||
      (e.accessCode || '').toLowerCase().includes(searchQuery) ||
      (e.description || '').toLowerCase().includes(searchQuery);
    const matchTopic = topicFilter === 'all' || e.topic === topicFilter;
    return matchSearch && matchTopic;
  });

  const container = document.getElementById('available-exams-grid');
  if (!container) return;

  container.innerHTML = '';

  if (publishedExams.length === 0) {
    container.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align: center; padding: 2.5rem;">
        <h4>ไม่พบชุดข้อสอบที่เปิดให้เข้าทำในขณะนี้</h4>
        <p style="margin: 0.35rem 0 0 0;">อาจารย์ผู้สอนยังไม่ได้เผยแพร่ชุดข้อสอบ หรือลองปรับตัวกรองการค้นหาด้านบน</p>
      </div>
    `;
    return;
  }

  publishedExams.forEach(exam => {
    const card = document.createElement('div');
    card.className = 'student-exam-card';

    const questionCount = exam.questions ? exam.questions.length : 0;
    const totalPoints = exam.questions ? exam.questions.reduce((sum, q) => sum + (q.points || 10), 0) : 0;
    const classLabel = (exam.assignedClassIds && exam.assignedClassIds.length > 0 && exam.assignedClassName)
      ? `🏫 ${escapeHtml(exam.assignedClassName)}`
      : '🌍 ข้อสอบทั่วไป';

    card.innerHTML = `
      <div>
        <div class="student-exam-card-header">
          <span class="badge badge-topic">${escapeHtml(translateTopic(exam.topic))}</span>
          <span class="exam-code-tag">${escapeHtml(exam.accessCode)}</span>
        </div>
        <h4>${escapeHtml(exam.title)}</h4>
        <div class="student-exam-meta" style="flex-wrap: wrap;">
          <span>⏱️ ${exam.durationMinutes} นาที</span>
          <span>📝 ${questionCount} ข้อ</span>
          <span>🎯 ${totalPoints} คะแนน</span>
          <span>${classLabel}</span>
        </div>
        <p style="font-size: 0.88rem; margin-bottom: 1rem;">
          ${escapeHtml(exam.description || 'แบบทดสอบวัดสมรรถนะทักษะภาษาอังกฤษ')}
        </p>
      </div>
      <button class="btn btn-primary" style="width: 100%;" onclick="window.EXAMFORGE.selectExamByCode('${escapeHtml(exam.accessCode)}')">
        เข้าทำข้อสอบชุดนี้ &rarr;
      </button>
    `;
    container.appendChild(card);
  });
}

// แสดงตารางประวัติการสอบของนักเรียนคนนี้
function renderStudentPersonalHistory() {
  const tbody = document.getElementById('student-personal-history-tbody');
  const emptyEl = document.getElementById('student-history-empty');
  const countBadge = document.getElementById('student-attempts-count');
  if (!tbody) return;

  tbody.innerHTML = '';

  const personal = AppState.personalAttempts || [];

  if (countBadge) countBadge.textContent = `${personal.length} การสอบ`;

  if (personal.length === 0) {
    if (emptyEl) emptyEl.style.display = 'block';
    return;
  }
  if (emptyEl) emptyEl.style.display = 'none';

  const sorted = [...personal].sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

  sorted.forEach(att => {
    const tr = document.createElement('tr');
    const badgeClass = att.percentage >= 70 ? 'badge-published' : att.percentage >= 50 ? 'badge-draft' : 'badge-closed';
    const dateStr = new Date(att.submittedAt).toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    tr.innerHTML = `
      <td><strong>${escapeHtml(att.examTitle)}</strong></td>
      <td><span class="badge badge-topic">${escapeHtml(translateTopic(att.topic))}</span></td>
      <td><strong>${att.score}</strong> / ${att.maxScore}</td>
      <td><span class="badge ${badgeClass}">${att.percentage}%</span></td>
      <td style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
      <td>
        <button class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.reviewExistingAttempt('${att.id}')">ดูผลสอบ</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function reviewExistingAttempt(attemptId) {
  const att = (AppState.personalAttempts || []).find(a => a.id === attemptId) || 
              (AppState.attempts || []).find(a => a.id === attemptId);
  if (!att) return;

  const exam = AppState.exams.find(e => e.id === att.examId) || {
    title: att.examTitle,
    topic: att.topic,
    visibility: 'immediate',
    questions: []
  };

  renderStudentResultsView(att, exam);
  navigateTo('view-student-results');
}

function handleFindExamByCode() {
  // ตรวจสอบการเข้าสู่ระบบ
  if (!AppState.currentUser) {
    showToast('กรุณาเข้าสู่ระบบก่อนเริ่มทำข้อสอบเพื่อบันทึกประวัติคะแนนของคุณ', 'warning');
    openAuthModal('signin');
    return;
  }

  const codeInput = document.getElementById('student-code-input');
  const enteredCode = (codeInput.value || '').trim().toUpperCase();
  const nameInput = document.getElementById('student-name-input');
  const studentName = (nameInput.value || '').trim() || AppState.currentUser.name;

  AppState.studentName = studentName;

  if (!enteredCode) {
    showToast('กรุณากรอกรหัสเข้าสอบ (เช่น VOCAB-101)', 'warning');
    codeInput.focus();
    return;
  }

  const matchedExam = AppState.exams.find(e => e.accessCode.toUpperCase() === enteredCode);

  if (!matchedExam) {
    showToast(`ไม่พบรหัสข้อสอบ "${enteredCode}" กรุณาตรวจสอบกับอาจารย์ผู้สอน`, 'error');
    return;
  }

  if (matchedExam.status === 'draft') {
    showToast(`ข้อสอบ "${matchedExam.title}" ยังเป็นฉบับร่าง ยังไม่เปิดให้เข้าทำ`, 'warning');
    return;
  }

  if (matchedExam.status === 'closed') {
    showToast(`ข้อสอบ "${matchedExam.title}" ปิดรับการสอบแล้ว`, 'warning');
    return;
  }

  showExamInstructions(matchedExam);
}

function selectExamByCode(accessCode) {
  document.getElementById('student-code-input').value = accessCode;
  handleFindExamByCode();
}

function showExamInstructions(exam) {
  AppState.activeExamSession = {
    exam: exam,
    startTime: null,
    answers: {},
    timeRemaining: exam.durationMinutes * 60
  };

  document.getElementById('instr-exam-title').textContent = exam.title;
  document.getElementById('instr-exam-topic').textContent = translateTopic(exam.topic);
  document.getElementById('instr-exam-desc').textContent = 
    exam.description || 'ยินดีต้อนรับสู่การสอบภาษาอังกฤษ โปรดอ่านคำชี้แจงด้านล่างให้ละเอียดก่อนเริ่มสอบ';
  document.getElementById('instr-duration').textContent = `${exam.durationMinutes} นาที`;
  document.getElementById('instr-questions-count').textContent = `${exam.questions ? exam.questions.length : 0} ข้อ`;

  const totalPoints = exam.questions ? exam.questions.reduce((sum, q) => sum + (q.points || 10), 0) : 0;
  document.getElementById('instr-max-points').textContent = `${totalPoints} คะแนน`;

  navigateTo('view-student-instructions');
}

// ==============================================================================
// 9. หน้าทำข้อสอบสดและนาฬิกานับถอยหลัง (LIVE EXAM RUNNER)
// ==============================================================================

function startLiveExamSession() {
  if (!AppState.activeExamSession || !AppState.activeExamSession.exam) {
    showToast('ไม่พบข้อมูลข้อสอบ กรุณากลับสู่พอร์ทัล', 'error');
    navigateTo('view-student-portal');
    return;
  }

  const exam = AppState.activeExamSession.exam;

  if (!exam.questions || exam.questions.length === 0) {
    showToast('ชุดข้อสอบนี้ยังไม่มีคำถาม', 'error');
    navigateTo('view-student-portal');
    return;
  }

  AppState.userSelectedAnswers = {};
  AppState.flaggedQuestions = {};
  AppState.currentQuestionIndex = 0;
  AppState.timerSecondsRemaining = exam.durationMinutes * 60;
  AppState.activeExamSession.startTime = new Date();

  document.getElementById('runner-exam-title').textContent = exam.title;
  document.getElementById('runner-exam-topic').textContent = translateTopic(exam.topic);

  renderQuestionPalette();
  renderCurrentQuestion();
  updateExamProgressStrip();

  updateTimerDisplay();
  if (AppState.examTimerInterval) clearInterval(AppState.examTimerInterval);
  AppState.examTimerInterval = setInterval(handleTimerTick, 1000);

  navigateTo('view-exam-session');
}

function handleTimerTick() {
  AppState.timerSecondsRemaining--;

  updateTimerDisplay();

  const timerBox = document.getElementById('runner-timer-box');
  if (AppState.timerSecondsRemaining <= 120) {
    timerBox?.classList.add('urgent');
  } else {
    timerBox?.classList.remove('urgent');
  }

  // เมื่อเวลาหมดลง ส่งข้อสอบอัตโนมัติ
  if (AppState.timerSecondsRemaining <= 0) {
    clearInterval(AppState.examTimerInterval);
    AppState.examTimerInterval = null;
    showToast('หมดเวลาสอบแล้ว! ระบบกำลังส่งข้อสอบของคุณโดยอัตโนมัติ', 'warning');
    submitFinalExam(true);
  }
}

function updateTimerDisplay() {
  const display = document.getElementById('runner-timer-display');
  if (!display) return;
  const seconds = Math.max(0, AppState.timerSecondsRemaining);
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;

  display.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function renderCurrentQuestion() {
  const exam = AppState.activeExamSession.exam;
  const questions = exam.questions;
  const qIndex = AppState.currentQuestionIndex;
  const q = questions[qIndex];

  document.getElementById('runner-question-counter').textContent = `ข้อที่ ${qIndex + 1} จากทั้งหมด ${questions.length} ข้อ`;
  document.getElementById('runner-question-points').textContent = `คะแนนข้อนี้: ${q.points || 10} คะแนน`;
  document.getElementById('runner-question-text').textContent = q.text;

  const optionsContainer = document.getElementById('runner-options-container');
  optionsContainer.innerHTML = '';

  const savedAnswer = AppState.userSelectedAnswers[qIndex];

  q.options.forEach((optText, optIdx) => {
    const isSelected = savedAnswer === optIdx;
    const label = document.createElement('label');
    label.className = `student-option-label ${isSelected ? 'selected' : ''}`;

    const letter = String.fromCharCode(65 + optIdx);

    label.innerHTML = `
      <input type="radio" name="active-q-answer" value="${optIdx}" ${isSelected ? 'checked' : ''} />
      <span class="student-option-letter">${letter}</span>
      <span class="student-option-text">${escapeHtml(optText)}</span>
    `;

    label.onclick = () => {
      AppState.userSelectedAnswers[qIndex] = optIdx;

      document.querySelectorAll('.student-option-label').forEach(l => l.classList.remove('selected'));
      label.classList.add('selected');

      updatePaletteButtonStatus(qIndex, true);
      updateExamProgressStrip();
    };

    optionsContainer.appendChild(label);
  });

  // อัปเดตสถานะปุ่มปักธงของข้อนี้
  const flagBtn = document.getElementById('btn-flag-question');
  const flagLabel = document.getElementById('btn-flag-label');
  const isFlagged = Boolean(AppState.flaggedQuestions[qIndex]);
  if (flagBtn) {
    flagBtn.classList.toggle('active', isFlagged);
  }
  if (flagLabel) {
    flagLabel.textContent = isFlagged ? 'ปักธงไว้ทบทวนแล้ว' : 'ปักธงไว้ทบทวน';
  }

  const prevBtn = document.getElementById('btn-prev-question');
  const nextBtn = document.getElementById('btn-next-question');

  prevBtn.disabled = qIndex === 0;

  if (qIndex === questions.length - 1) {
    nextBtn.textContent = 'ตรวจสอบ & ส่งข้อสอบ';
    nextBtn.className = 'btn btn-success';
  } else {
    nextBtn.textContent = 'ข้อถัดไป →';
    nextBtn.className = 'btn btn-primary';
  }

  highlightActivePaletteButton(qIndex);
}

function updateExamProgressStrip() {
  const exam = AppState.activeExamSession?.exam;
  if (!exam || !exam.questions) return;
  const total = exam.questions.length;
  const answered = Object.keys(AppState.userSelectedAnswers).length;
  const percent = total > 0 ? Math.round((answered / total) * 100) : 0;

  const textEl = document.getElementById('runner-progress-text');
  const pctEl = document.getElementById('runner-progress-percent');
  const fillEl = document.getElementById('runner-progress-fill');

  if (textEl) textEl.textContent = `ตอบแล้ว ${answered} จาก ${total} ข้อ`;
  if (pctEl) pctEl.textContent = `${percent}%`;
  if (fillEl) fillEl.style.width = `${percent}%`;
}

function toggleFlagCurrentQuestion() {
  const qIndex = AppState.currentQuestionIndex;
  const nextState = !AppState.flaggedQuestions[qIndex];
  AppState.flaggedQuestions[qIndex] = nextState;

  const flagBtn = document.getElementById('btn-flag-question');
  const flagLabel = document.getElementById('btn-flag-label');
  if (flagBtn) flagBtn.classList.toggle('active', nextState);
  if (flagLabel) flagLabel.textContent = nextState ? 'ปักธงไว้ทบทวนแล้ว' : 'ปักธงไว้ทบทวน';

  const paletteBtn = document.getElementById(`palette-btn-${qIndex}`);
  if (paletteBtn) paletteBtn.classList.toggle('flagged', nextState);
}

function renderQuestionPalette() {
  const exam = AppState.activeExamSession.exam;
  const container = document.getElementById('runner-palette-grid');
  container.innerHTML = '';

  exam.questions.forEach((_, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-btn';
    btn.id = `palette-btn-${idx}`;
    btn.textContent = idx + 1;

    btn.onclick = () => {
      AppState.currentQuestionIndex = idx;
      renderCurrentQuestion();
    };

    container.appendChild(btn);
  });
}

function updatePaletteButtonStatus(qIndex, isAnswered) {
  const btn = document.getElementById(`palette-btn-${qIndex}`);
  if (!btn) return;
  if (isAnswered) {
    btn.classList.add('answered');
  } else {
    btn.classList.remove('answered');
  }
}

function highlightActivePaletteButton(qIndex) {
  document.querySelectorAll('.palette-btn').forEach((btn, idx) => {
    if (idx === qIndex) {
      btn.classList.add('current');
    } else {
      btn.classList.remove('current');
    }
  });
}

function handleNextQuestion() {
  const exam = AppState.activeExamSession.exam;
  if (AppState.currentQuestionIndex < exam.questions.length - 1) {
    AppState.currentQuestionIndex++;
    renderCurrentQuestion();
  } else {
    promptSubmitExamConfirmation();
  }
}

function handlePrevQuestion() {
  if (AppState.currentQuestionIndex > 0) {
    AppState.currentQuestionIndex--;
    renderCurrentQuestion();
  }
}

function promptSubmitExamConfirmation() {
  const exam = AppState.activeExamSession.exam;
  const totalQuestions = exam.questions.length;
  const answeredCount = Object.keys(AppState.userSelectedAnswers).length;
  const unansweredCount = totalQuestions - answeredCount;

  const summary = document.getElementById('submit-modal-summary');
  if (unansweredCount === 0) {
    summary.innerHTML = `คุณตอบคำถามครบ <strong>ทั้ง ${totalQuestions} ข้อแล้ว</strong> พร้อมส่งข้อสอบแล้วหรือไม่?`;
  } else {
    summary.innerHTML = `
      คุณตอบคำถามแล้ว <strong>${answeredCount} จาก ${totalQuestions} ข้อ</strong><br/>
      <span style="color: var(--warning-text); font-weight: 600;">⚠️ ยังเหลือข้อที่ยังไม่ได้ตอบอีก ${unansweredCount} ข้อ!</span>
    `;
  }

  openModal('modal-submit-confirm');
}

// ==============================================================================
// 10. ระบบตรวจคะแนนและผลการสอบ (SCORING & RESULTS)
// ==============================================================================

async function submitFinalExam(isAutoSubmit = false) {
  closeModal('modal-submit-confirm');

  if (AppState.examTimerInterval) {
    clearInterval(AppState.examTimerInterval);
    AppState.examTimerInterval = null;
  }

  const exam = AppState.activeExamSession.exam;
  const questions = exam.questions;
  const answers = AppState.userSelectedAnswers;

  let totalScore = 0;
  let maxScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;

  questions.forEach((q, idx) => {
    const qPoints = q.points || 10;
    maxScore += qPoints;

    const chosenOption = answers[idx];
    if (typeof chosenOption === 'number' && chosenOption === q.correctAnswer) {
      totalScore += qPoints;
      correctCount++;
    } else {
      incorrectCount++;
    }
  });

  const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
  const durationUsedSeconds = (exam.durationMinutes * 60) - Math.max(0, AppState.timerSecondsRemaining);

  const attemptId = `att-${Date.now()}`;
  const attemptRecord = {
    id: attemptId,
    studentId: AppState.currentUser?.uid || 'guest-student',
    studentName: AppState.currentUser?.name || AppState.studentName || 'นักเรียน',
    examId: exam.id,
    examTitle: exam.title,
    topic: exam.topic,
    score: totalScore,
    maxScore: maxScore,
    percentage: percentage,
    correctCount: correctCount,
    incorrectCount: incorrectCount,
    timeTakenSeconds: Math.max(1, durationUsedSeconds),
    submittedAt: new Date().toISOString(),
    answers: { ...answers }
  };

  // บันทึกผลสอบขึ้น Cloud Firestore ทันที
  try {
    showToast('กำลังส่งผลสอบไปยังระบบ Cloud Firestore...', 'info');
    await setDoc(doc(db, 'attempts', attemptId), attemptRecord);
    showToast('ส่งข้อสอบและบันทึกผลสำเร็จ!', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `attempts/${attemptId}`);
  }

  renderStudentResultsView(attemptRecord, exam);
  navigateTo('view-student-results');
}

function renderStudentResultsView(attempt, exam) {
  document.getElementById('result-exam-title').textContent = exam.title;
  document.getElementById('result-exam-topic').textContent = translateTopic(exam.topic);
  document.getElementById('result-student-name').textContent = attempt.studentName;

  document.getElementById('result-score-percent').textContent = `${attempt.percentage}%`;
  document.getElementById('result-raw-score').textContent = `${attempt.score} / ${attempt.maxScore}`;
  document.getElementById('result-correct-count').textContent = attempt.correctCount;
  document.getElementById('result-incorrect-count').textContent = attempt.incorrectCount;

  const mins = Math.floor(attempt.timeTakenSeconds / 60);
  const secs = attempt.timeTakenSeconds % 60;
  document.getElementById('result-time-taken').textContent = `${mins} นาที ${secs} วินาที`;

  const scoreCircle = document.getElementById('result-score-circle');
  const gradeLabel = document.getElementById('result-grade-label');
  const titleEl = document.getElementById('result-performance-title');
  const msgEl = document.getElementById('result-performance-msg');

  scoreCircle.classList.remove('pass', 'fail');

  if (attempt.percentage >= 90) {
    scoreCircle.classList.add('pass');
    gradeLabel.textContent = 'เกรด A (ยอดเยี่ยม)';
    titleEl.textContent = 'ผลการประเมินยอดเยี่ยมมาก!';
    msgEl.textContent = 'คุณมีความรู้ความเข้าใจในโครงสร้างภาษาอังกฤษและคำศัพท์ในระดับดีเลิศ';
  } else if (attempt.percentage >= 80) {
    scoreCircle.classList.add('pass');
    gradeLabel.textContent = 'เกรด B (ดีมาก)';
    titleEl.textContent = 'ผลการประเมินอยู่ในเกณฑ์ดีมาก!';
    msgEl.textContent = 'คุณสามารถใช้ไวยากรณ์และทำความเข้าใจบทความภาษาอังกฤษได้เป็นอย่างดี';
  } else if (attempt.percentage >= 70) {
    scoreCircle.classList.add('pass');
    gradeLabel.textContent = 'เกรด C (ดี)';
    titleEl.textContent = 'ผลการประเมินผ่านเกณฑ์น่าพอใจ!';
    msgEl.textContent = 'คุณมีพื้นฐานที่ดี สามารถทบทวนคำอธิบายเฉลยด้านล่างเพื่อพัฒนาให้ดียิ่งขึ้น';
  } else if (attempt.percentage >= 60) {
    scoreCircle.classList.add('pass');
    gradeLabel.textContent = 'เกรด D (ผ่านเกณฑ์)';
    titleEl.textContent = 'ผ่านเกณฑ์มาตรฐานขั้นต่ำ';
    msgEl.textContent = 'ควรทบทวนไวยากรณ์และคำศัพท์ที่ทำผิดเพื่อเพิ่มความมั่นใจในการใช้งานจริง';
  } else {
    scoreCircle.classList.add('fail');
    gradeLabel.textContent = 'เกรด F (ควรปรับปรุง)';
    titleEl.textContent = 'ยังไม่ผ่านเกณฑ์การประเมิน';
    msgEl.textContent = 'แนะนำให้ศึกษาทบทวนเนื้อหาและปรึกษาอาจารย์ผู้สอน พร้อมดูคำอธิบายเฉลยด้านล่าง';
  }

  const reviewContainer = document.getElementById('results-review-container');
  const hiddenNotice = document.getElementById('results-hidden-notice');
  const listContainer = document.getElementById('results-questions-review-list');

  // ตรวจสอบการตั้งค่าการเปิดเผยเฉลยของชุดข้อสอบ
  if (exam.visibility === 'score_only') {
    reviewContainer.style.display = 'none';
    hiddenNotice.style.display = 'block';
  } else {
    reviewContainer.style.display = 'block';
    hiddenNotice.style.display = 'none';
    listContainer.innerHTML = '';

    if (exam.questions && exam.questions.length > 0) {
      exam.questions.forEach((q, idx) => {
        const userChoice = attempt.answers ? attempt.answers[idx] : undefined;
        const isCorrect = typeof userChoice === 'number' && userChoice === q.correctAnswer;
        const card = document.createElement('div');
        card.className = `review-question-card ${isCorrect ? 'correct' : 'incorrect'}`;

        const optionsHtml = q.options.map((opt, optIdx) => {
          const isUserChoice = userChoice === optIdx;
          const isAnswerKey = q.correctAnswer === optIdx;

          let extraClass = '';
          let badgeText = '';

          if (isAnswerKey) {
            extraClass = 'correct-answer';
            badgeText = '✓ เฉลยข้อที่ถูกต้อง';
          } else if (isUserChoice && !isCorrect) {
            extraClass = 'user-selected-wrong';
            badgeText = '✗ คำตอบที่คุณเลือก';
          }

          return `
            <div class="review-option ${extraClass}">
              <span><strong>${String.fromCharCode(65 + optIdx)}.</strong> ${escapeHtml(opt)}</span>
              ${badgeText ? `<span>${badgeText}</span>` : ''}
            </div>
          `;
        }).join('');

        card.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
            <span class="question-number-badge">ข้อที่ ${idx + 1}</span>
            <span class="badge ${isCorrect ? 'badge-published' : 'badge-closed'}">
              ${isCorrect ? 'ตอบถูกต้อง (+10 คะแนน)' : 'ตอบผิด (0 คะแนน)'}
            </span>
          </div>
          <p style="font-weight: 600; color: var(--navy-dark); margin-bottom: 0.75rem;">${escapeHtml(q.text)}</p>
          <div class="review-options-list">${optionsHtml}</div>
          ${q.explanation ? `<div class="explanation-box"><strong>คำอธิบายจากอาจารย์:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
        `;

        listContainer.appendChild(card);
      });
    }
  }
}

// ==============================================================================
// 11. ระบบวิเคราะห์ผลสัมฤทธิ์ทางการเรียนและส่งออก CSV (ANALYTICS & CSV)
// ==============================================================================

function renderAnalyticsDashboard() {
  const exams = AppState.exams;
  const attempts = AppState.attempts;

  const filterSelect = document.getElementById('analytics-exam-filter');
  if (!filterSelect) return;

  const currentSelectedExam = filterSelect.value || 'all';
  filterSelect.innerHTML = '<option value="all">ภาพรวม: ข้อสอบทุกชุด (All Exams)</option>';
  exams.forEach(e => {
    const opt = document.createElement('option');
    opt.value = e.id;
    opt.textContent = `${e.title} (${e.accessCode})`;
    if (e.id === currentSelectedExam) opt.selected = true;
    filterSelect.appendChild(opt);
  });

  const selectedExamId = filterSelect.value;
  const filteredAttempts = selectedExamId === 'all' 
    ? attempts 
    : attempts.filter(a => a.examId === selectedExamId);

  const emptyState = document.getElementById('analytics-empty-state');
  if (filteredAttempts.length === 0) {
    if (emptyState) emptyState.style.display = 'block';
    document.getElementById('analytics-attempts').textContent = '0';
    document.getElementById('analytics-avg-score').textContent = '0%';
    document.getElementById('analytics-high-score').textContent = '0%';
    document.getElementById('analytics-low-score').textContent = '0%';
    document.getElementById('attempts-count-label').textContent = '0 รายการ';
    document.getElementById('student-results-tbody').innerHTML = '';
    document.getElementById('question-analysis-tbody').innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">ยังไม่มีข้อมูลการส่งข้อสอบ</td></tr>';
    renderScoreDistributionBars([0, 0, 0, 0, 0, 0], 0);
    renderTopicAccuracyBars({});
    return;
  }

  if (emptyState) emptyState.style.display = 'none';

  // 1. ตัวชี้วัดสรุปผล
  const totalAttempts = filteredAttempts.length;
  const percentages = filteredAttempts.map(a => a.percentage);
  const avgPercent = Math.round(percentages.reduce((a, b) => a + b, 0) / totalAttempts);
  const maxPercent = Math.max(...percentages);
  const minPercent = Math.min(...percentages);

  document.getElementById('analytics-attempts').textContent = totalAttempts;
  document.getElementById('analytics-avg-score').textContent = `${avgPercent}%`;
  document.getElementById('analytics-high-score').textContent = `${maxPercent}%`;
  document.getElementById('analytics-low-score').textContent = `${minPercent}%`;
  document.getElementById('attempts-count-label').textContent = `${totalAttempts} รายการ`;

  // 2. การกระจายคะแนน (Score Distribution)
  const distribution = [0, 0, 0, 0, 0, 0];
  percentages.forEach(p => {
    if (p < 50) distribution[0]++;
    else if (p < 60) distribution[1]++;
    else if (p < 70) distribution[2]++;
    else if (p < 80) distribution[3]++;
    else if (p < 90) distribution[4]++;
    else distribution[5]++;
  });
  renderScoreDistributionBars(distribution, totalAttempts);

  // 3. ความแม่นยำตามหมวดหมู่
  const topicStats = {};
  filteredAttempts.forEach(attempt => {
    const exam = exams.find(e => e.id === attempt.examId);
    if (!exam || !exam.questions) return;

    exam.questions.forEach((q, idx) => {
      const qTopic = q.topic || exam.topic || 'General';
      if (!topicStats[qTopic]) {
        topicStats[qTopic] = { correct: 0, total: 0 };
      }
      topicStats[qTopic].total++;
      if (attempt.answers && attempt.answers[idx] === q.correctAnswer) {
        topicStats[qTopic].correct++;
      }
    });
  });
  renderTopicAccuracyBars(topicStats);

  // 4. ตารางวิเคราะห์คำถาม
  renderQuestionAnalysisTable(selectedExamId, filteredAttempts, exams);

  // 5. ตารางประวัตินักเรียน
  renderStudentAttemptsTable(filteredAttempts);
}

function renderScoreDistributionBars(distribution, totalCount) {
  const maxVal = Math.max(...distribution, 1);

  distribution.forEach((count, idx) => {
    const bar = document.getElementById(`dist-bar-${idx}`);
    const val = document.getElementById(`dist-val-${idx}`);
    if (bar && val) {
      val.textContent = count;
      const heightPercent = Math.max(6, Math.round((count / maxVal) * 100));
      bar.style.height = `${heightPercent}%`;
    }
  });
}

function renderTopicAccuracyBars(topicStats) {
  const container = document.getElementById('topic-performance-container');
  if (!container) return;
  container.innerHTML = '';

  const topics = Object.keys(topicStats);
  if (topics.length === 0) {
    container.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">ไม่มีข้อมูลหมวดหมู่ในตัวกรองนี้</p>';
    return;
  }

  const colorClasses = ['fill-blue', 'fill-green', 'fill-purple', 'fill-amber'];

  topics.forEach((topicName, idx) => {
    const stat = topicStats[topicName];
    const accuracy = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
    const colorClass = colorClasses[idx % colorClasses.length];

    const itemDiv = document.createElement('div');
    itemDiv.innerHTML = `
      <div class="progress-item-header">
        <span>${escapeHtml(translateTopic(topicName))} (${stat.correct}/${stat.total} ข้อที่ตอบถูก)</span>
        <strong>${accuracy}%</strong>
      </div>
      <div class="progress-bar-bg">
        <div class="progress-bar-fill ${colorClass}" style="width: ${accuracy}%;"></div>
      </div>
    `;
    container.appendChild(itemDiv);
  });
}

function renderQuestionAnalysisTable(selectedExamId, filteredAttempts, exams) {
  const tbody = document.getElementById('question-analysis-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  let targetQuestions = [];
  if (selectedExamId !== 'all') {
    const ex = exams.find(e => e.id === selectedExamId);
    if (ex && ex.questions) {
      targetQuestions = ex.questions.map((q, idx) => ({ ...q, examId: ex.id, index: idx }));
    }
  } else {
    exams.forEach(ex => {
      if (ex.questions) {
        ex.questions.forEach((q, idx) => {
          targetQuestions.push({ ...q, examId: ex.id, index: idx });
        });
      }
    });
  }

  if (targetQuestions.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">ไม่พบข้อมูลข้อสอบ</td></tr>';
    return;
  }

  targetQuestions.slice(0, 10).forEach((q, rowIdx) => {
    let correct = 0;
    let incorrect = 0;

    filteredAttempts.forEach(att => {
      if (att.examId === q.examId && att.answers) {
        if (att.answers[q.index] === q.correctAnswer) {
          correct++;
        } else {
          incorrect++;
        }
      }
    });

    const total = correct + incorrect;
    const rate = total > 0 ? Math.round((correct / total) * 100) : 0;
    const rateColor = rate >= 75 ? 'var(--success-base)' : rate >= 50 ? 'var(--warning-base)' : 'var(--danger-base)';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>ข้อ #${rowIdx + 1}</strong></td>
      <td>
        <span style="font-weight: 500; color: var(--navy-dark);">${escapeHtml(q.text.substring(0, 75))}${q.text.length > 75 ? '...' : ''}</span>
      </td>
      <td><span class="badge badge-topic">${escapeHtml(translateTopic(q.topic || 'English'))}</span></td>
      <td style="color: var(--success-base); font-weight: 600;">${correct}</td>
      <td style="color: var(--danger-base); font-weight: 600;">${incorrect}</td>
      <td>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          <strong style="color: ${rateColor}; min-width: 40px;">${rate}%</strong>
          <div class="progress-bar-bg" style="width: 80px; height: 6px;">
            <div class="progress-bar-fill" style="width: ${rate}%; background-color: ${rateColor};"></div>
          </div>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function renderStudentAttemptsTable(filteredAttempts) {
  const tbody = document.getElementById('student-results-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const sorted = [...filteredAttempts].sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));

  sorted.forEach(att => {
    const tr = document.createElement('tr');
    const badgeClass = att.percentage >= 70 ? 'badge-published' : att.percentage >= 50 ? 'badge-draft' : 'badge-closed';
    const dateStr = new Date(att.submittedAt).toLocaleDateString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    tr.innerHTML = `
      <td><strong>${escapeHtml(att.studentName)}</strong></td>
      <td>${escapeHtml(att.examTitle)}</td>
      <td>${att.score} / ${att.maxScore}</td>
      <td><span class="badge ${badgeClass}">${att.percentage}%</span></td>
      <td><span class="badge badge-topic">${escapeHtml(translateTopic(att.topic))}</span></td>
      <td style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
    `;
    tbody.appendChild(tr);
  });
}

/**
 * ส่งออกไฟล์ CSV พร้อมรองรับภาษาไทย (UTF-8 with BOM)
 */
function exportResultsToCSV() {
  const attempts = AppState.attempts;
  if (attempts.length === 0) {
    showToast('ไม่มีประวัติการสอบสำหรับส่งออกไฟล์', 'warning');
    return;
  }

  const headers = ['รหัสการสอบ (ID)', 'ชื่อนักเรียน', 'ชื่อชุดข้อสอบ', 'หมวดหมู่', 'คะแนนที่ได้', 'คะแนนเต็ม', 'ร้อยละ', 'จำนวนข้อถูก', 'จำนวนข้อผิด', 'เวลาที่ใช้ (วินาที)', 'วันที่เวลาส่ง'];

  const rows = attempts.map(a => [
    `"${a.id}"`,
    `"${a.studentName.replace(/"/g, '""')}"`,
    `"${a.examTitle.replace(/"/g, '""')}"`,
    `"${translateTopic(a.topic)}"`,
    a.score,
    a.maxScore,
    `${a.percentage}%`,
    a.correctCount,
    a.incorrectCount,
    a.timeTakenSeconds,
    `"${new Date(a.submittedAt).toLocaleString('th-TH')}"`
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `examforge_ผลคะแนน_${Date.now()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  showToast('ส่งออกและดาวน์โหลดไฟล์ CSV ผลคะแนนสำเร็จ!', 'success');
}

function exportJSONBackup() {
  const data = {
    exams: AppState.exams,
    attempts: AppState.attempts,
    questionBank: AppState.questionBank,
    exportedAt: new Date().toISOString()
  };

  const jsonString = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `examforge_backup_${Date.now()}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  showToast('ดาวน์โหลดไฟล์สำรองข้อมูล JSON แล้ว', 'info');
}

/**
 * รวม HTML, CSS และ JavaScript ทั้งหมดให้เป็นไฟล์เดียว (Single File HTML)
 */
async function downloadStandaloneHTML() {
  try {
    showToast('กำลังประมวลผลและสร้างไฟล์ index.html รวมก้อนเดียว...', 'info');

    const [cssRes, htmlRes, jsRes, cfgRes] = await Promise.all([
      fetch('./style.css').then(r => r.text()),
      fetch('./index.html').then(r => r.text()),
      fetch('./script.js').then(r => r.text()),
      fetch('./firebase-applet-config.json').then(r => r.ok ? r.text() : '').catch(() => '')
    ]);

    const inlineJs = cfgRes
      ? jsRes.replace(/import\s+firebaseConfig\s+from\s+['"]\.\/firebase-applet-config\.json['"]\s+with\s+\{\s*type:\s*['"]json['"]\s*\};/, () => `const firebaseConfig = ${cfgRes.trim()};`)
      : jsRes;

    let combinedHTML = htmlRes.replace(
      /<link\s+rel="stylesheet"\s+href="(?:\.\/)?style\.css"\s*\/?>/i,
      () => `<style>\n${cssRes}\n</style>`
    );

    combinedHTML = combinedHTML.replace(
      /<script\s+type="module"\s+src="(?:\.\/)?script\.js"><\/script>/i,
      () => `<script type="module">\n${inlineJs}\n</script>`
    );

    const blob = new Blob([combinedHTML], { type: 'text/html;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'index.html';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast('ดาวน์โหลดไฟล์ index.html รวมสำเร็จ! นำไปวางใน GitHub ได้เลย', 'success');
  } catch (err) {
    console.error('Error generating standalone HTML:', err);
    showToast('ไม่สามารถสร้างไฟล์รวมได้ กรุณาลองใหม่อีกครั้ง', 'error');
  }
}

async function downloadSourceZip() {
  try {
    showToast('กำลังเตรียมดาวน์โหลดไฟล์ซอร์สโค้ด (.ZIP)...', 'info');
    const res = await fetch('./examforge-source.zip');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'examforge-source.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('ดาวน์โหลดไฟล์ examforge-source.zip สำเร็จ!', 'success');
  } catch (err) {
    console.error('Error downloading source zip:', err);
    showToast('ไม่สามารถดาวน์โหลดจากหน้านี้ได้ กรุณาใช้ปุ่ม Download App มุมขวาบนของ AI Studio', 'error');
  }
}

// ==============================================================================
// 12. ตัวช่วยแปลและกล่องข้อความ (HELPERS & MODALS)
// ==============================================================================

function translateTopic(topic) {
  const map = {
    'Vocabulary': 'คำศัพท์ (Vocabulary)',
    'Grammar': 'ไวยากรณ์ (Grammar)',
    'Tenses': 'กาลเวลา (Tenses)',
    'Reading': 'การอ่าน (Reading)',
    'General English': 'ภาษาอังกฤษทั่วไป'
  };
  return map[topic] || topic;
}

function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.add('active');
}

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) modal.classList.remove('active');
}

function openAuthModal(defaultTab = 'signin') {
  switchAuthTab(defaultTab);
  openModal('modal-auth');
}

function switchAuthTab(tab) {
  const btnSignIn = document.getElementById('tab-btn-signin');
  const btnSignUp = document.getElementById('tab-btn-signup');
  const panelSignIn = document.getElementById('auth-panel-signin');
  const panelSignUp = document.getElementById('auth-panel-signup');
  const panelForgot = document.getElementById('auth-panel-forgot');
  const titleEl = document.getElementById('auth-modal-main-title');

  if (tab === 'signin') {
    btnSignIn?.classList.add('active');
    btnSignUp?.classList.remove('active');
    if (panelSignIn) panelSignIn.style.display = 'block';
    if (panelSignUp) panelSignUp.style.display = 'none';
    if (panelForgot) panelForgot.style.display = 'none';
    if (titleEl) titleEl.textContent = 'เข้าสู่ระบบ (Sign In)';
  } else if (tab === 'signup') {
    btnSignIn?.classList.remove('active');
    btnSignUp?.classList.add('active');
    if (panelSignIn) panelSignIn.style.display = 'none';
    if (panelSignUp) panelSignUp.style.display = 'block';
    if (panelForgot) panelForgot.style.display = 'none';
    if (titleEl) titleEl.textContent = 'สมัครสมาชิกใหม่ (Create Account)';
  } else if (tab === 'forgot') {
    btnSignIn?.classList.remove('active');
    btnSignUp?.classList.remove('active');
    if (panelSignIn) panelSignIn.style.display = 'none';
    if (panelSignUp) panelSignUp.style.display = 'none';
    if (panelForgot) panelForgot.style.display = 'block';
    if (titleEl) titleEl.textContent = 'กู้คืนรหัสผ่าน (Forgot Password)';
  }
}

function selectRoleInRegister(role) {
  const cardStudent = document.getElementById('card-role-student');
  const cardTeacher = document.getElementById('card-role-teacher');
  const roleInput = document.getElementById('selected-register-role');
  const studentBox = document.getElementById('box-student-fields');
  const teacherBox = document.getElementById('box-teacher-fields');

  if (role === 'teacher') {
    cardStudent?.classList.remove('selected');
    cardTeacher?.classList.add('selected');
    if (roleInput) roleInput.value = 'teacher';
    if (studentBox) studentBox.style.display = 'none';
    if (teacherBox) teacherBox.style.display = 'block';
  } else {
    cardStudent?.classList.add('selected');
    cardTeacher?.classList.remove('selected');
    if (roleInput) roleInput.value = 'student';
    if (studentBox) studentBox.style.display = 'block';
    if (teacherBox) teacherBox.style.display = 'none';
  }
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  const icon = type === 'success' ? '✓' : type === 'error' ? '⚠️' : 'ℹ️';

  toast.innerHTML = `<span>${icon}</span> <span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function toggleLanguage() {
  if (AppState.currentLanguage === 'th') {
    AppState.currentLanguage = 'en';
    document.getElementById('lang-flag').textContent = '🇬🇧';
    document.getElementById('lang-label').textContent = 'English';
    showToast('Switched to English interface.', 'info');
  } else {
    AppState.currentLanguage = 'th';
    document.getElementById('lang-flag').textContent = '🇹🇭';
    document.getElementById('lang-label').textContent = 'ภาษาไทย';
    showToast('เปลี่ยนเป็นเมนูภาษาไทยแล้ว', 'info');
  }
}

// ==============================================================================
// 12B. ระบบจัดการห้องเรียน ปวช./ปวส. (VOCATIONAL CLASSROOMS MODULE)
// ==============================================================================

function generateClassJoinCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `NR${suffix}`;
}

function openCreateClassModal() {
  document.getElementById('class-name-input').value = '';
  document.getElementById('class-level-select').value = 'ปวช.';
  document.getElementById('class-group-input').value = '';
  document.getElementById('class-semester-input').value = '1/2569';
  document.getElementById('class-code-input').value = generateClassJoinCode();
  openModal('modal-create-class');
}

async function handleCreateClassSubmit() {
  if (!AppState.currentUser || (AppState.currentUser.role !== 'teacher' && AppState.currentUser.role !== 'admin')) {
    showToast('เฉพาะครูผู้สอนที่ได้รับอนุมัติจึงจะสร้างห้องเรียนได้', 'error');
    return;
  }

  const name = document.getElementById('class-name-input').value.trim();
  const level = document.getElementById('class-level-select').value;
  const gradeGroup = document.getElementById('class-group-input').value.trim();
  const department = document.getElementById('class-dept-select').value;
  const semester = document.getElementById('class-semester-input').value.trim() || '1/2569';
  const code = document.getElementById('class-code-input').value.trim().toUpperCase();

  if (!name || !gradeGroup || !code) {
    showToast('กรุณากรอกชื่อห้องเรียน กลุ่มห้อง และรหัสเข้าห้องเรียนให้ครบถ้วน', 'warning');
    return;
  }

  const duplicate = AppState.classes.find(c => (c.code || '').toUpperCase() === code);
  if (duplicate) {
    showToast(`รหัสห้องเรียน "${code}" ถูกใช้งานแล้ว กรุณาสุ่มรหัสใหม่`, 'error');
    return;
  }

  const classId = `cls-${Date.now()}`;
  const classRecord = {
    id: classId,
    name,
    code,
    level,
    gradeGroup,
    department,
    subject: name,
    semester,
    teacherId: AppState.currentUser.uid,
    teacherName: AppState.currentUser.name || 'ครูผู้สอน',
    studentCount: 0,
    createdAt: new Date().toISOString()
  };

  try {
    await setDoc(doc(db, 'classes', classId), classRecord);
    closeModal('modal-create-class');
    showToast(`สร้างห้องเรียน "${name}" (รหัส: ${code}) สำเร็จ!`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `classes/${classId}`);
  }
}

function renderTeacherClasses() {
  const grid = document.getElementById('teacher-classes-grid');
  const countBadge = document.getElementById('teacher-class-count-badge');
  if (!grid) return;

  const isAdmin = AppState.currentUser?.role === 'admin';
  const myClasses = isAdmin
    ? AppState.classes
    : AppState.classes.filter(c => c.teacherId === AppState.currentUser?.uid || !c.teacherId);

  if (countBadge) countBadge.textContent = `${myClasses.length} ห้องเรียน`;

  if (myClasses.length === 0) {
    grid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align: center; padding: 2.25rem;">
        <div class="empty-state-icon">🏫</div>
        <h4>ยังไม่มีกลุ่มห้องเรียนที่สร้างไว้</h4>
        <p style="margin: 0.4rem 0 1rem 0;">คลิก "+ สร้างห้องเรียนใหม่" เพื่อสร้างห้องเรียน ปวช./ปวส. และรับรหัส 6 หลักให้นักเรียนเข้าร่วม</p>
        <button type="button" class="btn btn-primary btn-sm" onclick="window.EXAMFORGE.openCreateClassModal()">+ สร้างห้องเรียนแรก</button>
      </div>
    `;
    return;
  }

  grid.innerHTML = '';
  myClasses.forEach(cls => {
    const approvedStudents = AppState.classMembers.filter(m => m.classId === cls.id && m.status === 'approved').length;
    const pendingStudents = AppState.classMembers.filter(m => m.classId === cls.id && m.status === 'pending').length;

    const card = document.createElement('div');
    card.className = `class-card ${cls.level === 'ปวส.' ? 'pvs' : ''}`;
    card.innerHTML = `
      <div>
        <div class="class-card-header">
          <span class="badge badge-topic">${escapeHtml(cls.level)} · ${escapeHtml(cls.gradeGroup)}</span>
          <span class="class-code-badge" title="รหัสเข้าห้องเรียน">${escapeHtml(cls.code)}</span>
        </div>
        <h4 style="margin-bottom: 0.25rem;">${escapeHtml(cls.name)}</h4>
        <div class="class-meta-row">
          <span>🏛️ ${escapeHtml(cls.department || 'วิทยาลัยเทคนิคนางรอง')}</span>
        </div>
        <div class="class-meta-row">
          <span>📅 ภาคเรียน ${escapeHtml(cls.semester || '1/2569')}</span>
          <span>·</span>
          <span>👥 สมาชิก ${approvedStudents} คน${pendingStudents > 0 ? ` (รออนุมัติ ${pendingStudents})` : ''}</span>
        </div>
      </div>
      <div class="class-actions-row">
        <button type="button" class="btn btn-secondary btn-sm" style="flex: 1;" onclick="window.EXAMFORGE.copyText('${escapeHtml(cls.code)}', 'คัดลอกรหัสห้องเรียน ${escapeHtml(cls.code)} แล้ว')">
          คัดลอกรหัส
        </button>
        <button type="button" class="btn btn-primary btn-sm" style="flex: 1;" onclick="window.EXAMFORGE.openClassRosterModal('${cls.id}')">
          จัดการรายชื่อ
        </button>
      </div>
    `;
    grid.appendChild(card);
  });
}

function renderTeacherClassRequests() {
  const tbody = document.getElementById('teacher-class-requests-tbody');
  const countEl = document.getElementById('pending-class-requests-count');
  if (!tbody) return;

  const isAdmin = AppState.currentUser?.role === 'admin';
  const myClassIds = new Set(
    (isAdmin ? AppState.classes : AppState.classes.filter(c => c.teacherId === AppState.currentUser?.uid))
      .map(c => c.id)
  );

  const relevantRequests = (AppState.classMembers || []).filter(m => isAdmin || myClassIds.has(m.classId));
  const pendingCount = relevantRequests.filter(m => m.status === 'pending').length;

  if (countEl) countEl.textContent = `${pendingCount} คำขอรออนุมัติ`;

  if (relevantRequests.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; color: var(--text-muted); padding: 2rem;">
          ยังไม่มีคำขอเข้าร่วมห้องเรียนจากนักเรียน/นักศึกษา
        </td>
      </tr>
    `;
    return;
  }

  const sorted = [...relevantRequests].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return new Date(b.joinedAt) - new Date(a.joinedAt);
  });

  tbody.innerHTML = '';
  sorted.forEach(req => {
    const tr = document.createElement('tr');
    const dateStr = req.joinedAt ? new Date(req.joinedAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-';
    const statusBadge = req.status === 'approved'
      ? '<span class="approved-badge">อนุมัติแล้ว</span>'
      : req.status === 'rejected'
        ? '<span class="rejected-badge">ปฏิเสธแล้ว</span>'
        : '<span class="pending-badge">รออนุมัติ</span>';

    tr.innerHTML = `
      <td><strong>${escapeHtml(req.studentName)}</strong></td>
      <td style="font-family: var(--font-mono);">${escapeHtml(req.studentCode || '-')}</td>
      <td>${escapeHtml(req.className || req.classCode || '-')}</td>
      <td>${escapeHtml(req.department || '-')}</td>
      <td style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
      <td>${statusBadge}</td>
      <td style="text-align: right;">
        <div class="action-buttons-group" style="justify-content: flex-end;">
          ${req.status !== 'approved' ? `<button type="button" class="btn btn-success btn-sm" onclick="window.EXAMFORGE.updateClassMemberStatus('${req.id}', 'approved')">✓ อนุมัติ</button>` : ''}
          ${req.status !== 'rejected' ? `<button type="button" class="btn btn-danger btn-sm" onclick="window.EXAMFORGE.updateClassMemberStatus('${req.id}', 'rejected')">ปฏิเสธ</button>` : ''}
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function updateClassMemberStatus(memberId, newStatus) {
  try {
    await updateDoc(doc(db, 'class_members', memberId), {
      status: newStatus,
      reviewedAt: new Date().toISOString()
    });
    showToast(newStatus === 'approved' ? 'อนุมัติให้นักเรียนเข้าห้องเรียนแล้ว' : 'ปฏิเสธคำขอเข้าห้องเรียนแล้ว', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `class_members/${memberId}`);
  }
}

function openClassRosterModal(classId) {
  const cls = AppState.classes.find(c => c.id === classId);
  if (!cls) return;

  AppState.activeRosterClassId = classId;
  document.getElementById('roster-modal-title').textContent = cls.name;
  document.getElementById('roster-modal-subtitle').textContent = `${cls.level} · ${cls.gradeGroup} · ${cls.department || ''}`;
  document.getElementById('roster-class-code').textContent = cls.code;
  document.getElementById('roster-class-semester').textContent = cls.semester || '1/2569';

  const members = AppState.classMembers.filter(m => m.classId === classId);
  const approved = members.filter(m => m.status === 'approved');
  document.getElementById('roster-approved-count').textContent = `${approved.length} คน`;

  const listEl = document.getElementById('roster-members-list');
  if (members.length === 0) {
    listEl.innerHTML = `<p style="text-align: center; color: var(--text-muted); padding: 1.5rem;">ยังไม่มีนักเรียนส่งคำขอเข้าร่วมห้องเรียนนี้ สามารถแจ้งรหัส <strong>${escapeHtml(cls.code)}</strong> ให้นักเรียนกรอกในพอร์ทัลได้ทันที</p>`;
  } else {
    listEl.innerHTML = '';
    members.forEach(m => {
      const row = document.createElement('div');
      row.className = 'roster-student-row';
      const statusBadge = m.status === 'approved'
        ? '<span class="approved-badge">สมาชิก</span>'
        : m.status === 'rejected'
          ? '<span class="rejected-badge">ปฏิเสธ</span>'
          : '<span class="pending-badge">รออนุมัติ</span>';
      row.innerHTML = `
        <div>
          <strong>${escapeHtml(m.studentName)}</strong>
          <div style="font-size: 0.8rem; color: var(--text-muted);">
            รหัส: ${escapeHtml(m.studentCode || '-')} · ${escapeHtml(m.department || '-')}
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 0.5rem;">
          ${statusBadge}
          ${m.status === 'pending' ? `<button type="button" class="btn btn-success btn-sm" onclick="window.EXAMFORGE.updateClassMemberStatus('${m.id}', 'approved'); window.EXAMFORGE.openClassRosterModal('${classId}')">อนุมัติ</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.EXAMFORGE.removeClassMember('${m.id}', '${classId}')">นำออก</button>
        </div>
      `;
      listEl.appendChild(row);
    });
  }

  openModal('modal-class-roster');
}

async function removeClassMember(memberId, classId) {
  try {
    await deleteDoc(doc(db, 'class_members', memberId));
    showToast('นำรายชื่อออกจากห้องเรียนแล้ว', 'info');
    if (classId) {
      setTimeout(() => openClassRosterModal(classId), 200);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `class_members/${memberId}`);
  }
}

async function handleDeleteCurrentClass() {
  const classId = AppState.activeRosterClassId;
  if (!classId) return;
  try {
    await deleteDoc(doc(db, 'classes', classId));
    AppState.activeRosterClassId = null;
    closeModal('modal-class-roster');
    showToast('ลบห้องเรียนเรียบร้อยแล้ว', 'info');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `classes/${classId}`);
  }
}

function populateExamBuilderClasses(selectedValue = 'all') {
  const select = document.getElementById('exam-assigned-classes-select');
  if (!select) return;
  const currentVal = selectedValue || select.value || 'all';
  select.innerHTML = '<option value="all">🌍 ทุกห้องเรียน / ข้อสอบทั่วไป (All Classes)</option>';
  (AppState.classes || []).forEach(cls => {
    const opt = document.createElement('option');
    opt.value = cls.id;
    opt.textContent = `🏫 ${cls.name} (${cls.gradeGroup} · รหัส ${cls.code})`;
    if (cls.id === currentVal) opt.selected = true;
    select.appendChild(opt);
  });
}

function openStudentJoinClassModal() {
  if (!AppState.currentUser) {
    showToast('กรุณาเข้าสู่ระบบก่อนขอเข้าร่วมห้องเรียน', 'warning');
    openAuthModal('signin');
    return;
  }
  document.getElementById('student-join-class-code').value = '';
  openModal('modal-join-class');
}

async function handleStudentJoinClassSubmit() {
  if (!AppState.currentUser) {
    openAuthModal('signin');
    return;
  }
  const code = (document.getElementById('student-join-class-code').value || '').trim().toUpperCase();
  if (!code) {
    showToast('กรุณากรอกรหัสห้องเรียน 6 หลัก', 'warning');
    return;
  }

  try {
    const qClass = query(collection(db, 'classes'), where('code', '==', code));
    const snap = await getDocs(qClass);
    if (snap.empty) {
      showToast(`ไม่พบห้องเรียนรหัส "${code}" กรุณาตรวจสอบกับครูผู้สอน`, 'error');
      return;
    }

    const classDoc = snap.docs[0];
    const cls = { id: classDoc.id, ...classDoc.data() };

    const already = (AppState.enrolledClasses || []).find(m => m.classId === cls.id);
    if (already) {
      showToast(`คุณได้ส่งคำขอเข้าห้องเรียน "${cls.name}" ไว้แล้ว`, 'info');
      closeModal('modal-join-class');
      return;
    }

    const memberId = `mem-${cls.id}-${AppState.currentUser.uid}`;
    await setDoc(doc(db, 'class_members', memberId), {
      id: memberId,
      classId: cls.id,
      className: `${cls.name} (${cls.gradeGroup})`,
      classCode: cls.code,
      studentId: AppState.currentUser.uid,
      studentName: AppState.currentUser.name || AppState.currentUser.email,
      studentCode: AppState.currentUser.studentCode || '-',
      department: AppState.currentUser.department || cls.department || '-',
      status: 'pending',
      joinedAt: new Date().toISOString()
    });

    closeModal('modal-join-class');
    showToast(`ส่งคำขอเข้าร่วม "${cls.name}" สำเร็จ! รอครูผู้สอนอนุมัติ`, 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'class_members');
  }
}

function renderStudentEnrolledClasses() {
  const emptyMsg = document.getElementById('student-no-classes-msg');
  const grid = document.getElementById('student-classes-grid');
  if (!grid || !emptyMsg) return;

  const enrolled = AppState.enrolledClasses || [];
  if (enrolled.length === 0) {
    emptyMsg.style.display = 'block';
    grid.style.display = 'none';
    grid.innerHTML = '';
    return;
  }

  emptyMsg.style.display = 'none';
  grid.style.display = 'grid';
  grid.innerHTML = '';

  enrolled.forEach(item => {
    const statusBadge = item.status === 'approved'
      ? '<span class="approved-badge">✓ อนุมัติแล้ว</span>'
      : item.status === 'rejected'
        ? '<span class="rejected-badge">✕ ปฏิเสธ</span>'
        : '<span class="pending-badge">⏳ รอครูอนุมัติ</span>';

    const card = document.createElement('div');
    card.className = 'class-card';
    card.innerHTML = `
      <div>
        <div class="class-card-header">
          <span class="class-code-badge">${escapeHtml(item.classCode || '-')}</span>
          ${statusBadge}
        </div>
        <h4 style="margin-bottom: 0.25rem;">${escapeHtml(item.className || 'ห้องเรียน')}</h4>
        <div class="class-meta-row">
          <span>🏛️ ${escapeHtml(item.department || 'วิทยาลัยเทคนิคนางรอง')}</span>
        </div>
      </div>
    `;
    grid.appendChild(card);
  });
}

// ==============================================================================
// 12C. ศูนย์ผู้ดูแลระบบหลัก & โปรไฟล์ผู้ใช้งาน (ADMIN DASHBOARD & USER PROFILE)
// ==============================================================================

function renderAdminDashboard() {
  renderAdminKPIs();
  renderAdminTeacherRequests();
  renderAdminUsers();
  renderAdminClassesOverview();
}

function renderAdminKPIs() {
  const users = AppState.allUsers || [];
  const pendingReqs = (AppState.teacherRequests || []).filter(r => r.status === 'pending');
  const approvedTeachers = users.filter(u => u.role === 'teacher').length;
  const totalStudents = users.filter(u => u.role === 'student').length;

  const elTotal = document.getElementById('admin-total-users');
  const elPending = document.getElementById('admin-pending-teachers');
  const elTeachers = document.getElementById('admin-approved-teachers');
  const elStudents = document.getElementById('admin-total-students');

  if (elTotal) elTotal.textContent = users.length;
  if (elPending) elPending.textContent = pendingReqs.length;
  if (elTeachers) elTeachers.textContent = approvedTeachers;
  if (elStudents) elStudents.textContent = totalStudents;
}

function renderAdminTeacherRequests() {
  const tbody = document.getElementById('admin-teacher-requests-tbody');
  if (!tbody) return;

  const reqs = AppState.teacherRequests || [];
  if (reqs.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; color: var(--text-muted); padding: 2.25rem;">
          ยังไม่มีคำขออนุมัติสิทธิ์ครูผู้สอนในขณะนี้
        </td>
      </tr>
    `;
    return;
  }

  const sorted = [...reqs].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return new Date(b.requestedAt) - new Date(a.requestedAt);
  });

  tbody.innerHTML = '';
  sorted.forEach(req => {
    const tr = document.createElement('tr');
    const dateStr = req.requestedAt ? new Date(req.requestedAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
    const statusBadge = req.status === 'approved'
      ? '<span class="approved-badge">อนุมัติแล้ว</span>'
      : req.status === 'rejected'
        ? '<span class="rejected-badge">ปฏิเสธแล้ว</span>'
        : '<span class="pending-badge">รออนุมัติ</span>';

    tr.innerHTML = `
      <td><strong>${escapeHtml(req.name)}</strong></td>
      <td>${escapeHtml(req.email)}</td>
      <td>${escapeHtml(req.department || '-')}</td>
      <td style="font-family: var(--font-mono);">${escapeHtml(req.teacherCode || '-')}</td>
      <td style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
      <td>${statusBadge}</td>
      <td style="text-align: right;">
        <div class="action-buttons-group" style="justify-content: flex-end;">
          ${req.status !== 'approved' ? `<button type="button" class="btn btn-success btn-sm" onclick="window.EXAMFORGE.reviewTeacherRequest('${req.id}', '${req.userId}', 'approved')">✓ อนุมัติเป็นครู</button>` : ''}
          ${req.status !== 'rejected' ? `<button type="button" class="btn btn-danger btn-sm" onclick="window.EXAMFORGE.reviewTeacherRequest('${req.id}', '${req.userId}', 'rejected')">ปฏิเสธ</button>` : ''}
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function reviewTeacherRequest(reqId, userId, decision) {
  try {
    await updateDoc(doc(db, 'teacher_requests', reqId), {
      status: decision,
      reviewedAt: new Date().toISOString(),
      reviewedBy: AppState.currentUser?.email || ROOT_ADMIN_EMAIL
    });
    await updateDoc(doc(db, 'users', userId), {
      role: decision === 'approved' ? 'teacher' : 'student'
    });
    showToast(decision === 'approved' ? 'อนุมัติสิทธิ์ครูผู้สอนสำเร็จ!' : 'ปฏิเสธคำขอและปรับสิทธิ์เป็นนักเรียนแล้ว', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `teacher_requests/${reqId}`);
  }
}

function renderAdminUsers() {
  const tbody = document.getElementById('admin-users-tbody');
  if (!tbody) return;

  const search = (document.getElementById('admin-user-search')?.value || '').toLowerCase().trim();
  const roleFilter = document.getElementById('admin-role-filter')?.value || 'all';

  const filtered = (AppState.allUsers || []).filter(u => {
    const matchSearch = !search ||
      (u.name || '').toLowerCase().includes(search) ||
      (u.email || '').toLowerCase().includes(search) ||
      (u.studentCode || '').toLowerCase().includes(search);
    const matchRole = roleFilter === 'all' || u.role === roleFilter;
    return matchSearch && matchRole;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">
          ไม่พบรายชื่อผู้ใช้งานที่ตรงกับเงื่อนไข
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = '';
  filtered.forEach(u => {
    const tr = document.createElement('tr');
    const dateStr = u.createdAt ? new Date(u.createdAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
    const roleBadge = u.role === 'admin'
      ? '<span class="admin-badge">🛡️ Admin</span>'
      : u.role === 'teacher'
        ? '<span class="badge badge-topic">👨‍🏫 ครูผู้สอน</span>'
        : u.role === 'pending_teacher'
          ? '<span class="pending-badge">⏳ รออนุมัติครู</span>'
          : '<span class="approved-badge">🎓 นักเรียน</span>';

    const eduInfo = u.role === 'student'
      ? `${escapeHtml(u.level || 'ปวช.')} ${escapeHtml(u.gradeGroup || '')} · ${escapeHtml(u.department || '-')}`
      : `${escapeHtml(u.department || 'วิทยาลัยเทคนิคนางรอง')}`;

    const isRoot = (u.email || '').toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase();

    tr.innerHTML = `
      <td><strong>${escapeHtml(u.name || '-')}</strong></td>
      <td>${escapeHtml(u.email || '-')}</td>
      <td>${roleBadge}</td>
      <td style="font-size: 0.84rem; color: var(--text-muted);">${eduInfo}</td>
      <td style="font-size: 0.82rem; color: var(--text-muted);">${dateStr}</td>
      <td style="text-align: right;">
        ${isRoot ? '<span style="font-size: 0.8rem; color: #6b21a8; font-weight: 600;">บัญชีผู้ดูแลหลัก</span>' : `
          <select style="padding: 0.35rem 0.6rem; border: 1px solid var(--border-color); border-radius: var(--radius-sm); font-size: 0.82rem;" onchange="window.EXAMFORGE.changeUserRoleByAdmin('${u.uid || u.id}', this.value)">
            <option value="student" ${u.role === 'student' ? 'selected' : ''}>นักเรียน</option>
            <option value="teacher" ${u.role === 'teacher' ? 'selected' : ''}>ครูผู้สอน</option>
            <option value="pending_teacher" ${u.role === 'pending_teacher' ? 'selected' : ''}>รออนุมัติ</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>ผู้ดูแลระบบ</option>
          </select>
        `}
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function changeUserRoleByAdmin(uid, newRole) {
  try {
    await updateDoc(doc(db, 'users', uid), { role: newRole });
    showToast('ปรับเปลี่ยนบทบาทผู้ใช้งานสำเร็จ!', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

function renderAdminClassesOverview() {
  const tbody = document.getElementById('admin-classes-tbody');
  const badge = document.getElementById('admin-classes-summary-badge');
  if (!tbody) return;

  const classes = AppState.classes || [];
  const exams = AppState.exams || [];
  if (badge) badge.textContent = `${classes.length} ห้องเรียน · ${exams.length} ข้อสอบ`;

  if (classes.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">
          ยังไม่มีห้องเรียนในระบบ
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = '';
  classes.forEach(cls => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(cls.name)}</strong></td>
      <td>${escapeHtml(cls.level)} · ${escapeHtml(cls.gradeGroup)}</td>
      <td>${escapeHtml(cls.department || '-')}</td>
      <td><span class="class-code-badge">${escapeHtml(cls.code)}</span></td>
      <td>${escapeHtml(cls.teacherName || '-')}</td>
      <td>${escapeHtml(cls.semester || '1/2569')}</td>
    `;
    tbody.appendChild(tr);
  });
}

function openUserProfileModal() {
  const u = AppState.currentUser;
  if (!u) return;

  document.getElementById('profile-email-display').textContent = u.email || '-';
  const roleMap = {
    admin: 'ผู้ดูแลระบบหลัก (Admin)',
    teacher: 'ครูผู้สอน (Teacher)',
    pending_teacher: 'รออนุมัติสิทธิ์ครู',
    student: 'นักเรียน / นักศึกษา'
  };
  document.getElementById('profile-role-display').textContent = roleMap[u.role] || 'ผู้ใช้งาน';
  document.getElementById('profile-name-input').value = u.name || '';
  document.getElementById('profile-code-input').value = u.studentCode || u.teacherCode || '';
  document.getElementById('profile-level-select').value = u.level || (u.role === 'teacher' ? 'ครูผู้สอน' : 'ปวช.');
  document.getElementById('profile-group-input').value = u.gradeGroup || '';
  document.getElementById('profile-dept-input').value = u.department || '';

  openModal('modal-user-profile');
}

async function handleSaveUserProfile() {
  const u = AppState.currentUser;
  if (!u) return;

  const name = document.getElementById('profile-name-input').value.trim();
  const code = document.getElementById('profile-code-input').value.trim();
  const level = document.getElementById('profile-level-select').value;
  const gradeGroup = document.getElementById('profile-group-input').value.trim();
  const department = document.getElementById('profile-dept-input').value.trim();

  if (!name) {
    showToast('กรุณากรอกชื่อ-นามสกุล', 'error');
    return;
  }

  const updates = {
    name,
    department,
    gradeGroup,
    ...(u.role === 'teacher' || u.role === 'admin' ? { teacherCode: code } : { studentCode: code, level })
  };

  try {
    await setDoc(doc(db, 'users', u.uid), updates, { merge: true });
    AppState.currentUser = { ...u, ...updates };
    AppState.studentName = name;
    updateHeaderUserUI();
    closeModal('modal-user-profile');
    showToast('บันทึกข้อมูลโปรไฟล์เรียบร้อยแล้ว', 'success');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${u.uid}`);
  }
}

async function handleVerifyPendingTeacherPasscode() {
  const u = AppState.currentUser;
  if (!u) return;
  const code = (document.getElementById('pending-teacher-passcode-input')?.value || '').trim();
  if (code !== TEACHER_PASSCODE_KEY) {
    showToast('รหัสยืนยันสิทธิ์ครูไม่ถูกต้อง กรุณาตรวจสอบกับผู้ดูแลระบบ', 'error');
    return;
  }
  try {
    await updateDoc(doc(db, 'users', u.uid), { role: 'teacher' });
    AppState.currentUser.role = 'teacher';
    updateHeaderUserUI();
    listenToRealtimeData();
    showToast('ยืนยันสิทธิ์ครูผู้สอนสำเร็จ! ยินดีต้อนรับสู่แดชบอร์ดครู', 'success');
    navigateTo('view-teacher', 'tab-overview');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${u.uid}`);
  }
}

async function handleRefreshPendingRole() {
  const u = AppState.currentUser;
  if (!u) return;
  try {
    const snap = await getDoc(doc(db, 'users', u.uid));
    if (snap.exists()) {
      const data = snap.data();
      AppState.currentUser = { ...u, ...data };
      updateHeaderUserUI();
      if (data.role === 'teacher' || data.role === 'admin') {
        listenToRealtimeData();
        showToast('บัญชีของคุณได้รับการอนุมัติสิทธิ์ครูผู้สอนแล้ว!', 'success');
        navigateTo('view-teacher', 'tab-overview');
      } else {
        showToast('คำขอของคุณยังอยู่ระหว่างรอผู้ดูแลระบบตรวจสอบ', 'info');
      }
    }
  } catch (err) {
    showToast('ไม่สามารถตรวจสอบสถานะได้ในขณะนี้', 'error');
  }
}

function copyTextToClipboard(text, successMsg = 'คัดลอกเรียบร้อยแล้ว') {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast(successMsg, 'success')).catch(() => showToast(text, 'info'));
  } else {
    showToast(text, 'info');
  }
}

// ==============================================================================
// 13. การตั้งค่าเหตุการณ์และเริ่มต้นระบบ (INITIALIZATION)
// ==============================================================================

document.addEventListener('DOMContentLoaded', () => {
  // เริ่มต้นตรวจจับสถานะ Firebase Authentication
  initAuthListener();

  // ปุ่มส่วนหัวหลัก
  document.getElementById('brand-home-btn')?.addEventListener('click', () => navigateTo('view-welcome'));
  document.getElementById('nav-home-btn')?.addEventListener('click', () => navigateTo('view-welcome'));
  document.getElementById('nav-admin-btn')?.addEventListener('click', () => navigateTo('view-admin'));
  document.getElementById('nav-teacher-btn')?.addEventListener('click', () => navigateTo('view-teacher', 'tab-overview'));
  document.getElementById('nav-student-btn')?.addEventListener('click', () => navigateTo('view-student-portal'));
  document.getElementById('lang-toggle-btn')?.addEventListener('click', toggleLanguage);

  // ปุ่ม Authentication & โปรไฟล์ในส่วนหัว
  document.getElementById('btn-header-login')?.addEventListener('click', () => openAuthModal('signin'));
  document.getElementById('btn-header-register')?.addEventListener('click', () => openAuthModal('signup'));
  document.getElementById('btn-header-profile')?.addEventListener('click', openUserProfileModal);
  document.getElementById('btn-save-user-profile')?.addEventListener('click', handleSaveUserProfile);
  document.getElementById('btn-header-logout')?.addEventListener('click', handleUserSignOut);

  // ปุ่มเข้าสู่ระบบด้วย Google
  document.getElementById('btn-google-signin')?.addEventListener('click', handleGoogleSignIn);

  // ปุ่มแสดง/ซ่อนรหัสผ่าน
  document.querySelectorAll('[data-toggle-pw]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-pw');
      const input = document.getElementById(targetId);
      if (!input) return;
      input.type = input.type === 'password' ? 'text' : 'password';
    });
  });

  // แท็บสลับใน Auth Modal
  document.getElementById('tab-btn-signin')?.addEventListener('click', () => switchAuthTab('signin'));
  document.getElementById('tab-btn-signup')?.addEventListener('click', () => switchAuthTab('signup'));
  document.getElementById('link-to-forgot')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchAuthTab('forgot');
  });
  document.getElementById('link-back-to-login')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchAuthTab('signin');
  });
  document.getElementById('link-signin-to-signup')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchAuthTab('signup');
  });
  document.getElementById('link-signup-to-signin')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchAuthTab('signin');
  });

  // สลับบทบาทในการลงทะเบียน
  document.getElementById('card-role-student')?.addEventListener('click', () => selectRoleInRegister('student'));
  document.getElementById('card-role-teacher')?.addEventListener('click', () => selectRoleInRegister('teacher'));

  // ฟอร์มเข้าสู่ระบบ (Sign In)
  document.getElementById('form-signin')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const pass = document.getElementById('login-password').value;
    handleUserSignIn(email, pass);
  });

  // ฟอร์มสมัครสมาชิก (Sign Up) พร้อมข้อมูลอาชีวศึกษา
  document.getElementById('form-signup')?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleUserRegistration({
      name: document.getElementById('reg-name').value.trim(),
      email: document.getElementById('reg-email').value.trim(),
      password: document.getElementById('reg-password').value,
      confirmPassword: document.getElementById('reg-confirm-password').value,
      role: document.getElementById('selected-register-role').value,
      studentCode: document.getElementById('reg-student-code')?.value.trim() || '',
      studentLevel: document.getElementById('reg-student-level')?.value || 'ปวช.',
      studentGroup: document.getElementById('reg-student-group')?.value.trim() || '',
      studentDept: document.getElementById('reg-student-dept')?.value || 'แผนกวิชาช่างยนต์',
      teacherDept: document.getElementById('reg-teacher-dept')?.value || 'แผนกวิชาสามัญสัมพันธ์ (หมวดภาษาต่างประเทศ)',
      teacherCode: document.getElementById('reg-teacher-code')?.value.trim() || '',
      teacherPasscode: document.getElementById('reg-teacher-passcode')?.value || ''
    });
  });

  // ฟอร์มลืมรหัสผ่าน (Forgot Password)
  document.getElementById('form-forgot')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = document.getElementById('forgot-email').value.trim();
    handleForgotPassword(email);
  });

  // แบนเนอร์รออนุมัติครู
  document.getElementById('btn-verify-pending-teacher')?.addEventListener('click', handleVerifyPendingTeacherPasscode);
  document.getElementById('btn-refresh-pending-role')?.addEventListener('click', handleRefreshPendingRole);

  // ปุ่มในหน้าต้อนรับ (Role Cards)
  document.getElementById('welcome-teacher-btn')?.addEventListener('click', () => {
    if (!AppState.currentUser) {
      selectRoleInRegister('teacher');
      openAuthModal('signin');
    } else if (AppState.currentUser.role === 'teacher' || AppState.currentUser.role === 'admin') {
      navigateTo('view-teacher', 'tab-overview');
    } else {
      showToast('บัญชีปัจจุบันของคุณยังไม่มีสิทธิ์ครูผู้สอน', 'warning');
      navigateTo('view-student-portal');
    }
  });

  document.getElementById('welcome-student-btn')?.addEventListener('click', () => {
    navigateTo('view-student-portal');
  });

  document.getElementById('welcome-quick-test-btn')?.addEventListener('click', () => {
    document.getElementById('student-code-input').value = 'VOCAB-101';
    navigateTo('view-student-portal');
    handleFindExamByCode();
  });

  // แถบเมนูด้านข้างของครู
  document.querySelectorAll('.sidebar-nav .nav-item').forEach(item => {
    item.addEventListener('click', () => {
      const tabId = item.getAttribute('data-tab');
      switchTeacherTab(tabId);
    });
  });
  document.getElementById('sidebar-student-switch')?.addEventListener('click', () => navigateTo('view-student-portal'));

  // ศูนย์ผู้ดูแลระบบ (Admin Dashboard)
  document.getElementById('btn-admin-go-teacher')?.addEventListener('click', () => navigateTo('view-teacher', 'tab-overview'));
  document.getElementById('btn-admin-go-student')?.addEventListener('click', () => navigateTo('view-student-portal'));
  document.getElementById('btn-refresh-admin-requests')?.addEventListener('click', () => {
    renderAdminDashboard();
    showToast('รีเฟรชข้อมูลผู้ดูแลระบบแล้ว', 'info');
  });
  document.getElementById('admin-user-search')?.addEventListener('input', renderAdminUsers);
  document.getElementById('admin-role-filter')?.addEventListener('change', renderAdminUsers);

  // ระบบห้องเรียน (Classrooms)
  document.getElementById('btn-open-create-class')?.addEventListener('click', openCreateClassModal);
  document.getElementById('btn-generate-class-code')?.addEventListener('click', () => {
    document.getElementById('class-code-input').value = generateClassJoinCode();
  });
  document.getElementById('btn-submit-create-class')?.addEventListener('click', handleCreateClassSubmit);
  document.getElementById('btn-open-student-join-class')?.addEventListener('click', openStudentJoinClassModal);
  document.getElementById('btn-submit-join-class')?.addEventListener('click', handleStudentJoinClassSubmit);
  document.getElementById('btn-copy-class-code')?.addEventListener('click', () => {
    const code = document.getElementById('roster-class-code')?.textContent || '';
    copyTextToClipboard(code, `คัดลอกรหัสห้องเรียน ${code} แล้ว`);
  });
  document.getElementById('btn-delete-current-class')?.addEventListener('click', handleDeleteCurrentClass);

  // ปุ่มสร้างข้อสอบ
  document.getElementById('btn-create-exam-top')?.addEventListener('click', startNewExamCreation);
  document.getElementById('btn-create-exam-tab')?.addEventListener('click', startNewExamCreation);
  document.getElementById('btn-view-all-exams')?.addEventListener('click', () => switchTeacherTab('tab-exams'));

  // การค้นหาและตัวกรองในแท็บข้อสอบ
  document.getElementById('filter-exam-search')?.addEventListener('input', renderFullExamsTable);
  document.getElementById('filter-exam-status')?.addEventListener('change', renderFullExamsTable);
  document.getElementById('filter-exam-topic')?.addEventListener('change', renderFullExamsTable);

  // คลังข้อสอบ
  document.getElementById('btn-add-bank-question')?.addEventListener('click', openAddBankItemModal);
  document.getElementById('bank-search-input')?.addEventListener('input', renderQuestionBankList);
  document.getElementById('bank-topic-filter')?.addEventListener('change', renderQuestionBankList);
  document.getElementById('btn-save-bank-item')?.addEventListener('click', saveBankItemFromModal);

  // การวิเคราะห์และส่งออก CSV
  document.getElementById('analytics-exam-filter')?.addEventListener('change', renderAnalyticsDashboard);
  document.getElementById('btn-export-csv')?.addEventListener('click', exportResultsToCSV);

  // การตั้งค่า
  document.getElementById('btn-reset-default-data')?.addEventListener('click', () => openModal('modal-reset-confirm'));
  document.getElementById('btn-confirm-reset-default')?.addEventListener('click', async () => {
    closeModal('modal-reset-confirm');
    await seedInitialExamsToFirestore();
    await seedInitialBankToFirestore();
    showToast('คืนค่าชุดข้อสอบมาตรฐานใน Firestore เรียบร้อยแล้ว', 'success');
  });
  document.getElementById('btn-export-json-backup')?.addEventListener('click', exportJSONBackup);
  document.getElementById('btn-download-standalone-html')?.addEventListener('click', downloadStandaloneHTML);
  document.getElementById('btn-quick-download-html-guide')?.addEventListener('click', downloadStandaloneHTML);
  document.getElementById('btn-download-source-zip')?.addEventListener('click', downloadSourceZip);

  // ควบคุมฟอร์มสร้างข้อสอบ
  document.getElementById('btn-cancel-editor')?.addEventListener('click', () => navigateTo('view-teacher', 'tab-exams'));
  document.getElementById('btn-cancel-editor-bottom')?.addEventListener('click', () => navigateTo('view-teacher', 'tab-exams'));
  document.getElementById('btn-generate-code')?.addEventListener('click', () => {
    document.getElementById('exam-code-input').value = generateUniqueExamCode();
  });
  document.getElementById('btn-add-question-builder')?.addEventListener('click', () => addQuestionToEditorForm());
  document.getElementById('btn-import-from-bank')?.addEventListener('click', openImportBankModal);
  document.getElementById('btn-save-draft')?.addEventListener('click', () => handleSaveExam('draft'));
  document.getElementById('btn-publish-exam')?.addEventListener('click', () => handleSaveExam('published'));

  // พอร์ทัลนักเรียน
  document.getElementById('btn-find-exam')?.addEventListener('click', handleFindExamByCode);
  document.getElementById('student-code-input')?.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') handleFindExamByCode();
  });
  document.getElementById('student-exam-search')?.addEventListener('input', renderStudentPortalExams);
  document.getElementById('student-exam-topic-filter')?.addEventListener('change', renderStudentPortalExams);

  // คำชี้แจงการสอบ
  document.getElementById('btn-back-to-portal')?.addEventListener('click', () => navigateTo('view-student-portal'));
  document.getElementById('btn-start-exam-session')?.addEventListener('click', startLiveExamSession);

  // การทำข้อสอบ
  document.getElementById('btn-prev-question')?.addEventListener('click', handlePrevQuestion);
  document.getElementById('btn-next-question')?.addEventListener('click', handleNextQuestion);
  document.getElementById('btn-flag-question')?.addEventListener('click', toggleFlagCurrentQuestion);
  document.getElementById('btn-finish-test')?.addEventListener('click', promptSubmitExamConfirmation);
  document.getElementById('btn-submit-exam-header')?.addEventListener('click', promptSubmitExamConfirmation);
  document.getElementById('btn-confirm-final-submit')?.addEventListener('click', () => submitFinalExam(false));

  // หน้าผลคะแนน
  document.getElementById('btn-return-portal')?.addEventListener('click', () => navigateTo('view-student-portal'));
  document.getElementById('btn-print-result')?.addEventListener('click', () => window.print());
  document.getElementById('btn-result-to-teacher')?.addEventListener('click', () => navigateTo('view-teacher', 'tab-analytics'));

  // ลบข้อสอบ
  document.getElementById('btn-confirm-delete-exam')?.addEventListener('click', executeDeleteExam);

  // ปิด Modal
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const modal = e.target.closest('.modal-overlay');
      if (modal) modal.classList.remove('active');
    });
  });

  document.querySelectorAll('.modal-overlay').forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('active');
    });
  });

  // เริ่มต้นแสดงผล
  renderFullExamsTable();
  renderStudentPortalExams();
  renderStudentPersonalHistory();
  initPWA();
  initQRCodeModal();
});

// ==============================================================================
// 16. PWA SUPPORT (Service Worker & Install Prompt)
// ==============================================================================
function initPWA() {
  if ('serviceWorker' in navigator) {
    const registerSW = () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service Worker registration failed:', err);
      });
    };
    if (document.readyState === 'complete') {
      registerSW();
    } else {
      window.addEventListener('load', registerSW, { once: true });
    }
  }

  let deferredInstallPrompt = null;
  const installBtn = document.getElementById('btn-install-pwa');
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (!installBtn || isStandalone) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn.style.display = 'inline-flex';
  });

  installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.style.display = 'none';
    if (outcome === 'accepted') {
      showToast('กำลังติดตั้งแอป EXAMFORGE ลงบนอุปกรณ์ของคุณ', 'success');
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn.style.display = 'none';
    showToast('ติดตั้งแอป EXAMFORGE เรียบร้อยแล้ว', 'success');
  });
}

// ==============================================================================
// 17. QR CODE DOWNLOAD MODAL (สำหรับสแกนเปิดและติดตั้งแอป)
// ==============================================================================
function isLocalhostUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function renderPwaQRCode(rawUrl) {
  const canvas = document.getElementById('pwa-qr-canvas');
  const previewEl = document.getElementById('pwa-qr-url-preview');
  const hintEl = document.getElementById('pwa-qr-localhost-hint');
  if (!canvas) return;

  const targetUrl = (rawUrl || '').trim();
  if (previewEl) previewEl.textContent = targetUrl || '-';
  if (hintEl) hintEl.style.display = isLocalhostUrl(targetUrl) ? 'block' : 'none';
  if (!targetUrl) return;

  try {
    await QRCode.toCanvas(canvas, targetUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    });
  } catch (err) {
    console.warn('QR generation error:', err);
  }
}

function openPwaQRModal() {
  const urlInput = document.getElementById('pwa-qr-url-input');
  if (urlInput && !urlInput.value.trim()) {
    urlInput.value = window.location.origin;
  }
  renderPwaQRCode(urlInput ? urlInput.value : window.location.origin);
  openModal('modal-pwa-qr');
}

async function downloadBrandedQRPng() {
  const urlInput = document.getElementById('pwa-qr-url-input');
  const targetUrl = (urlInput?.value || window.location.origin).trim();
  if (!targetUrl) {
    showToast('กรุณากรอกลิงก์ปลายทางก่อนดาวน์โหลด QR Code', 'warning');
    return;
  }

  try {
    const qrCanvas = document.createElement('canvas');
    await QRCode.toCanvas(qrCanvas, targetUrl, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' }
    });

    const poster = document.createElement('canvas');
    poster.width = 480;
    poster.height = 580;
    const ctx = poster.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, poster.width, poster.height);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, poster.width, 96);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 28px "Plus Jakarta Sans", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('EXAMFORGE', poster.width / 2, 46);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '15px "Sarabun", "Segoe UI", sans-serif';
    ctx.fillText('สแกนเพื่อเปิดและติดตั้งแอปข้อสอบภาษาอังกฤษ', poster.width / 2, 76);

    ctx.drawImage(qrCanvas, (poster.width - 360) / 2, 118, 360, 360);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px "Sarabun", "Segoe UI", sans-serif';
    ctx.fillText('วิทยาลัยเทคนิคนางรอง (ปวช. และ ปวส.)', poster.width / 2, 512);

    ctx.fillStyle = '#0284c7';
    ctx.font = '13px "JetBrains Mono", monospace';
    const captionUrl = targetUrl.length > 52 ? `${targetUrl.slice(0, 49)}...` : targetUrl;
    ctx.fillText(captionUrl, poster.width / 2, 542);

    const link = document.createElement('a');
    link.download = 'EXAMFORGE-QR-Download.png';
    link.href = poster.toDataURL('image/png');
    link.click();
    showToast('ดาวน์โหลดภาพ QR Code เรียบร้อยแล้ว', 'success');
  } catch (err) {
    console.error('Failed to export QR PNG:', err);
    showToast('ไม่สามารถสร้างไฟล์ภาพ QR Code ได้', 'error');
  }
}

function initQRCodeModal() {
  const urlInput = document.getElementById('pwa-qr-url-input');
  document.getElementById('btn-open-qr-modal')?.addEventListener('click', openPwaQRModal);
  document.getElementById('btn-settings-qr-app')?.addEventListener('click', openPwaQRModal);

  urlInput?.addEventListener('input', () => {
    renderPwaQRCode(urlInput.value);
  });

  document.getElementById('btn-reset-qr-url')?.addEventListener('click', () => {
    if (urlInput) {
      urlInput.value = window.location.origin;
      renderPwaQRCode(urlInput.value);
    }
  });

  document.getElementById('btn-copy-qr-url')?.addEventListener('click', () => {
    const val = (urlInput?.value || window.location.origin).trim();
    if (!val) return;
    copyTextToClipboard(val, 'คัดลอกลิงก์ติดตั้งแอปแล้ว');
  });

  document.getElementById('btn-download-qr-png')?.addEventListener('click', downloadBrandedQRPng);
}

// ส่งออกตัวแปรสำหรับทดสอบและใช้งานภายนอก
window.EXAMFORGE = {
  AppState,
  auth,
  db,
  navigateTo,
  previewExamDetails,
  startEditingExam,
  toggleExamStatus,
  promptDeleteExam,
  editBankQuestionItem,
  useBankItemInNewExam,
  deleteBankQuestionItem,
  selectExamByCode,
  removeQuestionFromBuilder,
  reviewExistingAttempt,
  openCreateClassModal,
  openClassRosterModal,
  updateClassMemberStatus,
  removeClassMember,
  reviewTeacherRequest,
  changeUserRoleByAdmin,
  openPwaQRModal,
  copyText: copyTextToClipboard
};

Object.assign(window, {
  previewExamDetails,
  startEditingExam,
  toggleExamStatus,
  promptDeleteExam,
  editBankQuestionItem,
  useBankItemInNewExam,
  deleteBankQuestionItem,
  selectExamByCode,
  removeQuestionFromBuilder,
  reviewExistingAttempt
});

