# Institute Portal -- User Guide

This guide is for institute administrators, teachers, clerks, and staff who use the Roviq Institute Portal to manage their institute's day-to-day operations.

---

## Table of Contents

1. [Logging In](#logging-in)
2. [Selecting Your Institute](#selecting-your-institute)
3. [Dashboard](#dashboard)
4. [Academics](#academics)
   - [Academic Years](#academic-years)
   - [Standards](#standards)
   - [Timetable](#timetable)
   - [Examinations & Report Cards](#examinations--report-cards)
5. [Admissions](#admissions)
   - [Enquiries](#enquiries)
   - [Applications](#applications)
   - [Statistics](#statistics)
6. [Billing](#billing)
   - [Subscription](#subscription)
   - [Invoices](#invoices)
   - [Payments](#payments)
7. [Settings](#settings)
   - [Institute Settings](#institute-settings)
   - [Privacy](#privacy)
   - [Notification Preferences](#notification-preferences)
   - [Notification Delivery](#notification-delivery)
   - [Sessions](#sessions)
8. [Audit Logs](#audit-logs)
9. [Account (Passkey Manager)](#account-passkey-manager)
10. [Sidebar Navigation Reference](#sidebar-navigation-reference)

---

## Logging In

1. Open the Institute Portal in your browser.
2. On the login page you will see two fields: **Campilot ID** and **Password**.
3. Enter the Campilot ID and password provided to you by your institute administrator.
4. Click **Log In**.

**Passkey login (optional):** If you have set up a passkey on your device, you can use it instead of typing your password. Click the **Log in with Passkey** option and follow your browser's prompt (fingerprint, face scan, or security key).

> **Tip:** If you have forgotten your password, contact your institute administrator to reset it.

---

## Selecting Your Institute

If your Campilot ID is associated with more than one institute (for example, a teacher who works at two institutes), you will see an **Institute Selection** page after logging in.

Each institute is shown as a card with:

- The institute's **name**
- The institute's **avatar/logo**
- Your **role** at that institute (e.g. Admin, Teacher, Clerk)

Click the card for the institute you want to work with. You will be taken to the dashboard for that institute.

> **Note:** You can switch institutes later from the header area without logging out.

---

## Dashboard

After logging in (and selecting your institute, if applicable), you arrive at the **Dashboard**.

The dashboard shows a welcome message and highlights areas that need your attention with **Get Started** cards:

| Card                        | What It Means                     | What to Do                      |
| --------------------------- | --------------------------------- | ------------------------------- |
| **No Students Enrolled**    | No students have been added yet   | Go to Users and add students    |
| **No Teachers Assigned**    | No teachers have been added yet   | Go to Users and add teachers    |
| **No Standards Configured** | Grade levels have not been set up | Go to Standards and create them |

If you are a teacher with classes scheduled today, a **Today's classes** card shows your day's timetable (with a link to your full timetable).

Below the cards you will find **Quick Links** for common tasks:

- **Standards** -- set up grade levels
- **Subjects** -- manage subjects
- **Users** -- manage students, teachers, and staff
- **Timetable** -- build and manage weekly class schedules
- **Settings** -- configure your institute

---

## Academics

### Academic Years

An academic year represents a full session (for example, 2025--26). You must have at least one active academic year before you can manage standards, sections, or subjects.

#### Viewing Academic Years

1. In the sidebar, click **Academic Years** (under the Academic group).
2. You will see a list of all academic years with their status (Active, Upcoming, Archived).

#### Creating a New Academic Year

1. On the Academic Years page, click the **Create** button.
2. Fill in the required details:
   - **Name** -- for example, "2025--26"
   - **Start Date** and **End Date**
3. Click **Save**.

The new academic year will be created in an inactive state.

#### Activating an Academic Year

1. Find the academic year you want to activate in the list.
2. Click **Activate** on its card. A dialog opens; nothing changes yet.
3. Read **What happens to students**: how many students move up, stay in the same class, or
   are not carried into the new year.
4. Check **Where each section goes**. Each section of the current year has one row: its
   students, the section they will go to, and how large that section will be against your
   institute's limit per section. Students keep the section with the same name (5-B goes to
   6-B). To send a whole section somewhere else, choose another section of the same class in
   the **Goes to** list. The choice is saved at once. Choose **Same name (automatic)** to undo
   it.
5. If a warning lists sections that would go over the limit, add a section in the new year or
   change where a section goes. The students are placed even when a section is over the limit.
6. Click **Activate**.

To move one student instead of a whole section, use the students list after activation.

> **Important:** Only one academic year can be active at a time. Activating a new year does not automatically archive the previous one -- you must archive it separately.

#### Archiving an Academic Year

1. Open the academic year you want to archive.
2. Click **Archive**.

Archived academic years are read-only. You can still view their data but cannot make changes.

---

### Standards

Standards represent grade levels at your institute (for example, Class 1, Class 2, up to Class 12).

#### Viewing Standards

1. In the sidebar, click **Standards** (under the Academic group).
2. You will see a list of all configured grade levels.

#### Creating a New Standard

1. On the Standards page, click the **Create** button.
2. Enter the standard name (for example, "Class 5").
3. Click **Save**.

#### Viewing Standard Details

1. Click on any standard in the list to open its detail page.
2. On the detail page you can see:
   - **Sections** assigned to this standard (for example, Section A, Section B)
   - **Subjects** assigned to this standard

From here you can add or remove sections and subjects as needed.

---

### Timetable

The **Timetable** module builds and manages weekly class schedules for your sections -- a grid of periods (with lunch breaks and optional extra classes) where each period on each working day is assigned a subject, teacher, and room. It also provides read-only section and staff views (with print / PDF download), a day schedule with one-off overrides (substitutions, cancellations), and a shortcut to take attendance for any period.

Located in the sidebar under **Academic > Timetable**. Create/edit requires **Institute Admin, Principal, Vice Principal, or Academic Coordinator**; teachers, students, and parents can view timetables.

**See the full step-by-step guide: [Timetable Help Guide](./timetable.md).**

---

### Examinations & Report Cards

The **Examinations** module manages offline (paper-based) examinations end to end: configurable grade schemes, exam terms, exams with a per-section/subject datesheet, bulk marks entry, computed section results with ranks, NEP topic-wise competency, co-scholastic grades, and term-aggregated **report cards** that students and parents can download as a PDF. It is offline-exam management only — there is no online quiz/test-taking engine; staff enter marks after the paper exam.

Three pages are grouped under **Academic** in the sidebar — **Examinations**, **Report Cards**, and **Grading Schemes**. Create/manage requires **Institute Admin, Principal, Vice Principal, Academic Coordinator, or Exam Coordinator** (a subject teacher enters marks for the subjects they teach, and sees the marks and results of the sections they teach). Students and parents can view their own published report cards.

Report cards are a paid feature. When your institute's plan does not include them, **Report Cards** shows a lock in the sidebar and the page explains what to do; exams, marks and results keep working, and saved report cards are kept. Ask your reseller to add Report cards to the plan: the page opens as soon as they do.

For the full technical reference (schema, enums, state machines, GraphQL surface), see **[Examinations & Report Cards feature doc](../features/examinations.md)**.

#### End-to-end staff flow

1. **Configure grading schemes** (one-time). On **Grading Schemes**, set up a scholastic scheme (e.g. CBSE 9-Point — grade bands tiling 0–100 with grade points) and, optionally, a co-scholastic A–E scheme. Scholastic bands are validated to cover 0–100 with no gaps or overlaps before they save.
2. **Create exam terms**. Create a term per academic year (for example "Term 1", "Term 2"), each with a weight used in the annual roll-up.
3. **Create an exam**. On **Examinations**, click create and pick the term, type (Unit Test, Mid-Term, Final, Practical, …), grade scheme, dates, and the term weight. A new exam starts in **Draft**.
4. **Build the datesheet**. On the exam detail page, add one datesheet row per (section, subject, component — Theory / Practical / Internal / Project / Oral), setting the date, time, max marks, pass marks, and room.
5. **Move the exam through its lifecycle**. The status flows `DRAFT → SCHEDULED → MARKS_ENTRY → LOCKED → RESULTS_PUBLISHED` (and finally `ARCHIVED`). Each step is a named action:
   - **Schedule** publishes the datesheet (`DRAFT → SCHEDULED`).
   - **Open marks entry** lets teachers record marks (`SCHEDULED → MARKS_ENTRY`).
   - **Lock** freezes the marks (`MARKS_ENTRY → LOCKED`); a locked exam can be re-opened to `MARKS_ENTRY` for corrections.
   - **Publish results** makes results visible (`LOCKED → RESULTS_PUBLISHED`).
   - Invalid jumps are rejected — the buttons only offer valid next states, matching the backend state machine.
6. **Enter marks**. While the exam is in **Marks Entry**, open the marks-entry grid for a datesheet row. The grid pre-loads the section roster; enter each student's obtained marks (or mark them absent / exempted). Every mark is range-checked against the row's max — out-of-range values are refused.
7. **View results & ranks**. The results table computes each student's per-subject result (summing components, honouring exemptions and absences), the grade from the exam's scheme, GPA, an overall PASS / COMPARTMENT / FAIL / ABSENT outcome (a subject the student missed counts as not passed: one or two such subjects is COMPARTMENT, more is FAIL; ABSENT only when every subject was missed), and a dense rank by aggregate percentage.
8. **Create a report card**. On **Report Cards**, create a template for a term: pick the grade scheme and toggle whether to include attendance %, co-scholastic grades, and NEP topic-wise competency. The template starts in **Draft**.
9. **Generate report cards**. Generate per-student instances for a section. The system aggregates every non-draft, non-archived exam in the term (weighted by each exam's term weight), grades the aggregate, pulls attendance over the exam span, folds in NEP topics and co-scholastic grades, and saves one immutable snapshot per student with a dense rank. Generating flips the card from `DRAFT → GENERATED`; you can regenerate to recompute from the latest marks.
10. **Publish report cards**. Publish releases all generated instances (`GENERATED → PUBLISHED`).
11. **Student / parent view**. Once published, students and parents see their own report cards and can **download the PDF** (server-rendered A4: summary, scholastic table, NEP topic-wise block, co-scholastic table, remarks).

> **Tip:** Co-scholastic areas (Discipline, Work Education, …) and NEP subject topics are configured once and reused; their per-student grades and competency levels are entered during the marks stage and flow into the report card automatically.

---

## Admissions

The **Admissions** module is the institute's CRM for prospective students. It tracks every prospect from the first phone call ("Enquiry") through the formal application pipeline, document verification, entrance test, offer, fee payment, and final enrolment as a student. Three pages are grouped under **Admission** in the sidebar:

- **Enquiries** -- new leads, contact tracking, follow-up scheduling
- **Applications** -- the formal pipeline once an applicant submits a form
- **Statistics** -- funnel and source breakdown for the entire admission programme

Required role: **Receptionist**, **Admin Clerk**, or **Institute Admin**. Other roles will see an "Access denied" message.

### Enquiries

Located in the sidebar under **Admission > Enquiries**.

#### Two view modes

The page opens in **Table** view by default. Click the toggle in the top-right to switch to **Kanban**:

- **Table** -- TanStack Table with sortable columns. Best for triaging by follow-up date or assignee.
- **Kanban** -- one column per enquiry status. Drag a card across columns to update its status (each drag fires the same `updateEnquiry` mutation as a manual edit).

#### Creating a new enquiry

1. Click **New enquiry** in the page header. A slide-over form opens from the right.
2. Fill the **Student**, **Parent / Guardian**, and **Source & Notes** sections. Required fields are marked with an asterisk; the parent phone must be a valid 10-digit Indian mobile starting with 6-9.
3. Click **Create enquiry**.
4. If a previous enquiry already exists for the same parent phone + class combination, the system flags the new row as a duplicate but still creates it -- staff can decide whether to merge.

Every newly-created enquiry is assigned a sequential **enquiry number** (for example `ENQ-000123`) which is shown on the row and used in parent communications. A save that fails does not use up a number.

#### Filtering and searching

The toolbar above the table provides:

- **Search** -- full-text search across student name and parent name
- **Status** -- filter by lifecycle state (NEW, CONTACTED, CAMPUS_VISITED, ...)
- **Source** -- filter by acquisition channel (WALK_IN, REFERRAL, GOOGLE, ...)
- **Class** -- filter by the class requested
- **Follow-up from / to** -- date range for the next scheduled follow-up

All filters are reflected in the URL so a filtered view can be shared via link. Click **Clear filters** to reset.

#### Following up

Each row shows the **Follow-up date**. If the date is in the past and the enquiry is still active, the date renders in red with a warning icon -- this surfaces overdue follow-ups at the top of the default sort order.

#### Converting to an application

When a parent commits to applying, click the **Convert to application** button on the enquiry row. A dialog asks for the **academic year** and **standard** to apply for. Submitting:

- Creates a formal admission application pre-filled with the enquiry data
- Marks the enquiry as `application_submitted` and links it to the new application
- Navigates to the Applications page focused on the new application

A converted enquiry cannot be converted again; the **Convert to application** button is disabled afterwards.

#### Real-time updates

The enquiry list subscribes to a tenant-scoped real-time feed. When another staff member creates an enquiry, a toast notification appears and the table refreshes automatically -- no page reload is needed.

### Applications

Located in the sidebar under **Admission > Applications**.

The Applications page is the formal pipeline. Each application moves through a sequence of statuses:

| Stage group  | Statuses                                                                         | Meaning                            |
| ------------ | -------------------------------------------------------------------------------- | ---------------------------------- |
| Initial      | `DRAFT`, `SUBMITTED`, `UNDER_REVIEW`                                             | Just received, being reviewed      |
| Verification | `DOCUMENTS_PENDING`, `DOCUMENTS_VERIFIED`                                        | Document collection and validation |
| Testing      | `TEST_SCHEDULED`, `TEST_COMPLETED`, `INTERVIEW_SCHEDULED`, `INTERVIEW_COMPLETED` | Entrance tests / interviews        |
| Offer        | `MERIT_LISTED`, `OFFER_MADE`, `OFFER_ACCEPTED`, `WAITLISTED`                     | Seat offer and acceptance          |
| Fee          | `FEE_PENDING`, `FEE_PAID`                                                        | Fee payment                        |
| Enrolled     | `ENROLLED`                                                                       | Student record created             |
| Closed       | `REJECTED`, `WITHDRAWN`, `EXPIRED`                                               | Terminal -- no further transitions |

#### Filtering

- **Status** -- filter by any of the 19 statuses above
- **Standard** -- filter by the requested grade
- **RTE only** -- show only Right to Education applications

#### Changing status

Click the **Move to** button on a row to open the status-change dialog. Only **valid next statuses** are listed; the dropdown enforces the same state machine as the backend so an invalid move is impossible. `ENROLLED` and `EXPIRED` are never offered here: `ENROLLED` is set only by **Approve & enrol**, so on a `FEE_PAID` application the button is disabled.

#### Offers and their deadline

Choosing **Offer made** also asks for the **last day to accept**: today up to 180 days ahead, seven days ahead by default. The list shows it under the status ("Accept by 05 Dec 2026").

- The offer stays open until the end of that day in the institute's time zone. After that it cannot be accepted, and its status becomes `EXPIRED` within 15 minutes; reload the list if it still shows the offer as open. `EXPIRED` is never chosen by hand.
- **Change deadline** on the row moves the day, earlier or later, while the offer is still open. An expired offer cannot be opened again.
- An offer made without a deadline shows "No deadline" and does not expire until one is set.

#### Approving and enrolling

When an application reaches `FEE_PAID`, an **Approve & enrol** button appears. Clicking it shows a confirmation dialog that asks for the **section** to place the student in (the sections of the applied class, with seats filled); it cannot be confirmed without one. This is a one-way action that:

1. Triggers the StudentAdmissionWorkflow on the backend
2. Creates the student's user account, profile, and academic placement
3. Generates an admission number from the institute's sequence
4. Links the parent guardian to the student
5. Notifies downstream systems (notifications, billing, etc.) via a `student.admitted` event

The application row shows an **Enrolment in progress...** indicator with a spinner while the workflow runs (typically a few seconds). The application stays `FEE_PAID` until the workflow has created the student; it then sets `ENROLLED` and the student link in one write and pushes the change to the page, and the student appears in the **Students** page under People. Approving the same application again while the workflow is running does nothing.

#### Rejecting

Click the **Reject** button (red) on any non-terminal application. A dialog asks for an optional reason (up to 255 characters). The reason and the rejection time are stored on the application and the reason is shown under the **Rejected** badge in the list.

#### RTE applications

Applications submitted under the RTE Act 2009 carry an **RTE** badge. The RTE flag is preserved through every status change and surfaces on the resulting student profile after enrolment.

### Statistics

Located in the sidebar under **Admission > Statistics**.

The Statistics page is a read-only dashboard with three views:

- **KPI cards** -- total enquiries, total applications, enquiry-to-application conversion %, application-to-enrolled conversion %
- **Funnel chart** -- a horizontal bar chart showing the count of applications at every stage of the pipeline (enquiry, application, document verification, test, offer, fee, enrolled)
- **Source breakdown** -- a pie chart showing where enquiries originated, plus a per-source conversion list (`applications/enquiries` and conversion %)

#### Date range

Use the tabs above the dashboard to filter the data:

- **This month** -- 1st of current month to today
- **Last month** -- the previous calendar month
- **This year** -- the current academic year (April 1 to today)
- **All time** (default) -- no filter

The filter is anchored to the **Asia/Kolkata** timezone -- a date range like "this month" includes events created at 23:30 IST on the last day, not just events before UTC midnight.

> **Tip:** The funnel chart works best with **All time** for a complete picture and with a narrower window (this month / last month) for trend comparisons.

---

## Billing

### Subscription

The Subscription page shows your institute's current plan and usage.

1. In the sidebar, click **Subscriptions** (under the Billing group).
2. You will see:
   - **Current Plan** name and status (Active, Trial, Expired, etc.)
   - **Billing Period** -- start and end dates
   - **Entitlements** -- the limits included in your plan:
     - Maximum number of **students**
     - Maximum number of **staff members**
     - Maximum **storage** allowed
   - **Paid features** -- the parts sold on top of the basics that your plan includes, such as Report cards

> **Tip:** If you are approaching your plan limits, contact your reseller to upgrade.

---

### Invoices

Invoices are bills generated for your subscription.

#### Viewing Invoices

1. In the sidebar, click **Invoices** (under the Billing group).
2. You will see a list of all invoices with their status (Paid, Pending, Overdue).
3. Click on any invoice to see full details including line items and amounts.

#### Paying an Invoice

There are two payment methods available:

**Option A -- UPI P2P (manual transfer):**

1. Open the invoice you want to pay.
2. Click **Pay via UPI**.
3. You will see:
   - A **QR code** you can scan with any UPI app (Google Pay, PhonePe, Paytm, etc.)
   - The **VPA (UPI ID)** you can copy and pay manually
4. After making the payment in your UPI app, come back and enter the **UTR number** (transaction reference) in the form.
5. Click **Submit**. Your payment will be verified.

**Option B -- Pay online (Razorpay or Cashfree):**

Your reseller decides which payment gateway your institute uses. The invoice page handles both.

1. Open the invoice you want to pay. **Pay Online** appears while the invoice is Sent, Partially Paid or Overdue.
2. Click **Pay Online**.
3. What happens next depends on the gateway:
   - **Razorpay:** a payment window opens on top of the invoice. Pay by UPI, card, net banking or wallet. When the payment succeeds, the window closes and the page says **Payment received**. If you close the window without paying, the page says the payment was not completed, and nothing is charged.
   - **Cashfree:** you are taken to Cashfree's payment page. After paying, Cashfree brings you back to the invoice. The page shows **Confirming your payment…** for a few seconds, then **Payment received**.
4. The invoice now shows **Paid** and the balance due is ₹0.00. The payment is listed under **Payment History**.

If you click **Pay Online** again before paying, the same payment is reopened, so no extra pending payments pile up. If the earlier payment window had already been paid (for example you closed the tab right after paying), the page records that payment and shows the invoice as paid.

**Messages you may see:**

| Message                                                      | What it means                                              | What to do                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Online payment is not set up for your institute yet          | Your reseller has not connected a payment gateway          | Pay by UPI (Option A) or contact your reseller                                                             |
| Online payment needs your institute's phone number and email | The gateway needs a contact number and email for the payer | Add them in **Settings → Institute**, then try again                                                       |
| The payment gateway could not be reached                     | The gateway did not respond                                | Wait a few minutes and try again                                                                           |
| The payment gateway has not confirmed this payment           | The gateway has not reported the payment as successful yet | If money was deducted, it is confirmed automatically, usually within minutes. Open the invoice again later |
| This invoice has already been paid                           | A payment for this invoice was already recorded            | Nothing; the page shows the latest status                                                                  |
| This invoice can no longer be paid                           | The invoice is cancelled, refunded or not yet issued       | Contact your reseller                                                                                      |

#### Downloading Invoice PDF

1. Open the invoice.
2. Click the **Download PDF** button.
3. The invoice will be downloaded to your device. You can print it for your records.

---

### Payments

The Payments page shows a history of all payments made by your institute.

1. In the sidebar, click **Payments** (under the Billing group).
2. Each payment entry shows:
   - **Date** of the payment
   - **Amount** paid (in INR)
   - **Method** icon (UPI, Card, Net Banking, etc.)
   - **Status** badge (Success, Pending, Failed)

---

## Settings

### Institute Settings

1. In the sidebar, click **Settings** (under the System group).
2. On this page you can view and update your institute's configuration, such as:
   - Institute name and contact details
   - Supported languages
   - Other institute-level preferences

Click **Save Changes** after making any modifications.

#### Storage

The **Storage** card on the Settings page shows how much storage your institute has used against the allowance of its plan.

- Files of the institute count, and so do documents and photos of its students, staff and guardians.
- A warning appears once 80% is used. At 100%, new uploads are refused with a message until files are deleted or the plan is upgraded.
- If your plan sets no limit, the card shows only what is used.

---

### Privacy

Read what the institute tells families about the personal data it keeps, see whom to contact, and raise a concern. In the sidebar, click **Privacy** (under the System group). Every member of the institute can open it.

The institute admin publishes the privacy notice:

1. Click **Write the privacy notice**, or **Publish a new version** when there is one already.
2. Type the English text (200 to 15,000 characters). **Insert headings** gives you section headings to fill in. The Hindi text is optional; without it, Hindi readers see the English text.
3. Click **Check and publish**. You see the text as guardians will see it, and how many guardians gave consent under the version you are replacing.
4. Click **Publish**. A published version cannot be edited or deleted; to change it, publish another one.

The **Version history** lists each version and the number of consent records that name it. Guardians cannot give consent until a notice is published. When a guardian turns a consent on, the notice opens first and is saved with the consent.

**Whom to contact** shows the person at the institute who answers questions about personal data. An admin sets it with **Add contact**: a name, and an e-mail, a phone number or both.

**Raise a concern** is for every member:

1. Click **Raise a concern**, choose what it is about and, for a guardian, the child.
2. Write 20 to 2,000 characters and click **Send**. The concern gets a number (for example `GRV-000012`) and cannot be edited or deleted.
3. The institute's answer, due within 90 days, appears under the concern on the same page. You can have five concerns without an answer at a time.

Concerns are not shown in a "View as" session. A concern about a child you are no longer linked to does not name the child.

**Concerns raised** is shown to the institute admin and the principal. Filter by status or **Overdue**, click a number to open it, **Mark as in progress** if you need time, then write the answer and click **Send answer**. An answer cannot be changed.

**Erase a child's data** is shown to guardians:

1. Click **Ask to erase data** and choose the child. You see what an approval would cover now, what is kept for now, and what is always kept. Some of what is covered may stay, when another record at the institute needs it.
2. Add a note if you like, click **Send the request** and confirm. The institute answers within 90 days; the request, its status and the result stay on the page.
3. Until the institute decides, **Take back** withdraws the request. Only the person who asked can take it back.

**Erasure requests** is shown to the institute admin, the principal and the clerk. **Record a written request** is for one that came on paper. Click a student to open a request:

- The admin and the principal **Approve** or **Reject** it. Rejecting needs a reason the family reads. Approving lists what will be erased and what will stay, asks for the student's admission number, erases at once what is listed, and cannot be undone. If the setup or the student's status changed meanwhile, the list is loaded again and you confirm it once more.
- **Approve** is off for a request you asked for or recorded, when you are or were a guardian of the student, and when you are the student: another person approves it. It is also off until the setup is saved. The reason is shown below the buttons.
- A warning appears when the guardian who asked no longer has access to the student.
- Numbers of records and files, and why something stays, are shown only to a person who may approve every request and has no part in this one: before the decision while the request waits, and in the result. Others see which data the setup erases and which it keeps. In a "View as" session nobody sees numbers.
- A request that **Stopped** says why and what was done so far; **Run it again** continues it. A request that stays on **Erasing** for long can be started again.
- While erasing is not switched on by Roviq, requests can be recorded and rejected, not approved.

**What an erasure request erases** is set up by the institute admin: for each kind of data, whether it is erased **while enrolled** and **after leaving**. **Use the recommended setup** fills in Roviq's suggestion; nothing applies until you click **Save**. Requests cannot be approved before the first save, and a request that is already approved keeps what was set up then. If another admin saves while you are making changes, the page says so and keeps your changes until you load the saved setup. Of the guardians, only the one the request came from is covered: name them when you record a written request. The admission register, certificates, consent history and logs are always kept.

**Automatic erasure** is shown to the institute admin. It is off until you set a period:

1. Click **Change** and enter the months for closed enquiries (6 to 120), the days for applications without admission (90 to 3,650), or both. An empty field keeps that data.
2. Click **Save**. You see how many enquiries and applications are already past the period; they are erased over the next nightly runs.
3. Click **Yes, erase automatically**. Erased data cannot be brought back.

The personal details of lost and dropped enquiries, and the form, rejection reason and documents of rejected, withdrawn and expired applications, are erased. An enquiry that became such an application is erased with it, when nobody has changed it for the same number of days and it has no follow-up date from today on. The rows stay in the counts; an erased enquiry is shown as "Details erased" and cannot be opened or converted again. Open applications and anything linked to a student are never touched. The audit log keeps its entries about earlier changes. To stop, empty both fields and save.

---

### Notification Preferences

Control which notifications you receive and through which channels.

1. In the sidebar, click **Notification Preferences** (under the System group).
2. You will see a matrix (grid) with:
   - **Rows** -- different notification types (for example, "New invoice generated", "Subscription expiring")
   - **Columns** -- delivery channels (for example, In-App, Email, SMS, WhatsApp)
3. Toggle each cell on or off based on your preference.

Changes are saved automatically.

---

### Notification Delivery

See who received each notification the institute sent, and what happened on each channel. The page is open to the institute admin and the principal.

1. In the sidebar, click **Notification delivery** (under the System group), or use the link on the notification settings page.
2. Each row is one message to one person: the time, the notification, the student it is about, the recipient and their relationship to the student, and one column per channel (push alert, WhatsApp, SMS, email).
3. A channel shows **Read**, **Delivered**, **Sent**, **Failed**, **Not sent** or **Waiting**. Under Failed, Not sent and Waiting the reason is given in words, for example "The guardian has not agreed to messages on this channel" or "No phone number or email on record". A dash means the channel was not part of this message.
4. Use the filters above the table (module, notification, channel, state, dates, **Important only**, **Not delivered only**). The filters stay in the page address, so a refreshed or shared link shows the same list.
5. Click **Export CSV** to download the rows shown.

**Who was notified.** A student's page and each row of a student's attendance history have a **Who was notified** link. It opens this page filtered to that student or to that attendance session.

"Read" is shown only where the provider reports it. A message that had already arrived another way is shown as "Not sent" on the remaining channels, with that reason.

---

### Sessions

View and manage your active login sessions.

1. In the sidebar, click **Sessions** (under the System group).
2. You will see a list of all devices and browsers where you are currently logged in, including:
   - Device/browser name
   - Last active time
   - Location (approximate)
3. To sign out from a specific session, click the **Sign Out** button next to it.

> **Security tip:** If you see a session you do not recognise, sign out of it immediately and change your password.

---

## Audit Logs

Audit Logs record all important actions performed within your institute. This helps administrators track who did what and when.

1. In the sidebar, click **Audit Logs** (under the System group).
2. You will see a chronological list of activities, including:
   - **Who** performed the action (user name)
   - **What** was done (for example, "Created standard Class 5", "Updated institute settings")
   - **When** it happened (date and time)

Actions that Roviq staff or your reseller take on your institute (for example suspending it, exporting its data or changing its plan) also appear here, marked **Roviq platform** or **Reseller**. For these entries you see which side acted, what was done and the stated reason; the person's name is not shown, because they are not a member of your institute.

Use the filters and search to find specific entries.

> **Note:** Audit logs are read-only. They cannot be edited or deleted.

---

## Account (Email Verification)

Verifying your email shows that the address is yours. Until you verify it, an institute or reseller cannot give your account a new role by typing your email.

1. In the sidebar, click **Account** (under the System group).
2. On the email card, click **Send verification code**. A 6-digit code is sent to your email.
3. Type the code and confirm. The code is valid for 10 minutes and allows 5 attempts.
4. You can ask for a new code after 60 seconds, up to 5 codes a day.

## Account (Passkey Manager)

Passkeys let you log in without a password, using your device's fingerprint sensor, face recognition, or a security key.

1. In the sidebar, click **Account** (under the System group).
2. You will see a list of passkeys registered to your account.
3. To add a new passkey:
   - Click **Add Passkey**.
   - Follow your browser's prompt to register a fingerprint, face, or security key.
   - Give the passkey a name (for example, "Office Laptop" or "My Phone").
4. To remove a passkey, click the **Delete** button next to it.

> **Tip:** Register passkeys on all devices you regularly use to make logging in faster and more secure.

---

## Sidebar Navigation Reference

The sidebar is organised into groups for easy access:

| Group        | Pages                                                                             |
| ------------ | --------------------------------------------------------------------------------- |
| **Overview** | Dashboard, Users                                                                  |
| **Academic** | Academic Years, Standards, Timetable, Examinations, Report Cards, Grading Schemes |
| **Billing**  | Subscriptions, Invoices, Payments                                                 |
| **System**   | Audit Logs, Settings, Notification Preferences, Privacy, Account                  |

Click any item in the sidebar to navigate directly to that page.
