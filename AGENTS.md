# BoothBook — กฎการทำงานของ Agent

## กฎเหล็กในการแก้ไขโค้ดและ UI
- **ห้ามแก้ไขส่วนอื่นที่ไม่เกี่ยวข้องกับส่วนที่จะแก้ไข**
- **คำทุกคำ ข้อความ ป้ายกำกับ (Labels) และเนื้อหาเดิมในส่วนอื่นให้คงไว้เหมือนเดิมทั้งหมด จนกว่าผู้ใช้จะสั่งให้เปลี่ยน**

## กฎการแยกสภาพแวดล้อม Dev และ Org ปลายทาง (Multi-Org Deploy)
- **`BoothBook`** (`/Users/itspopstix/BoothBook` · `https://boothbook.boothbook.workers.dev`) = **Dev (ตัวหลักสำหรับพัฒนาและทดสอบ)**
- **Org ปลายทาง (Production / External Orgs):**
  1. **`Stock`** (`/Users/itspopstix/Stock` · `https://stock.boothbook.workers.dev`) — ร้านหลัก (Prod)
  2. **`Beta`** (`/Users/itspopstix/Beta` · `https://beta.boothbook.workers.dev`) — สำหรับคนนอกทดสอบใช้งาน
  3. **`Ombrown`** (`/Users/itspopstix/Ombrown` · `https://ombrown.boothbook.workers.dev`) — Org ร้าน Ombrown
- **ห้ามแก้โค้ดตรงๆ บน `Stock`, `Beta`, หรือ `Ombrown` ก่อน `BoothBook` (Dev) เด็ดขาด** — ทุกการแก้บั๊กหรือเพิ่มฟีเจอร์ต้องทำและทดสอบบน `BoothBook` ก่อนเสมอ
- **กฎการ Deploy แบบบังคับ (MANDATORY):** เมื่อไหร่ก็ตามที่ผู้ใช้สั่งให้ deploy / นำโค้ดจาก **`BoothBook` ไปที่ `Stock`** จะต้อง **deploy โครงสร้างโค้ดชุดเดียวกันไปที่ทั้ง `Stock`, `Beta`, และ `Ombrown` พร้อมกันทุกครั้งเสมอ** (ครบทั้ง 3 Org)
- **ห้ามทับไฟล์ข้อมูลและตั้งค่าเฉพาะของแต่ละ Org เด็ดขาด:**
  - ห้ามคัดลอก `data/database.json` จาก Dev ไปยัง Org อื่น
  - คง `wrangler.jsonc` ของแต่ละ Org ไว้เหมือนเดิม (`stock`, `beta`, `ombrown`)
  - คง `src/services/seedData.ts` ของแต่ละ Org ไว้เหมือนเดิม (ข้อมูลเริ่มต้นและชื่อร้านของแต่ละ Org)
  - คง `src/components/LocalAuthGate.tsx` ของ `Stock` ไว้เหมือนเดิม (auto-login)
  - คงชื่อแอปใน `index.html` (`<title>`, `apple-mobile-web-app-title`) และ `public/manifest.webmanifest` ของ `Beta` และ `Ombrown` ไว้เหมือนเดิม

## กฎการเก็บรักษาข้อมูล (Persistence Invariants)
- ห้ามให้การดึงข้อมูลจาก Cloud (Google Sheets) เขียนทับข้อมูลในเครื่อง (`localStorage` / `IndexedDB`) ที่ใหม่กว่าและยังไม่ได้รับการยืนยันว่าซิงค์สำเร็จจริง (`ok`)
- ห้ามใช้เงื่อนไข `array.length > 0` เพื่อ fallback กลับไปข้อมูล `seed` — ต้องเคารพ array ว่าง (`[]`) เพื่อให้ข้อมูลที่ผู้ใช้ลบไปแล้วไม่เด้งกลับมาหลัง Refresh
