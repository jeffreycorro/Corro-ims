-- CorConDev HR — the paper exams on screen, and questions for three jobs that had none (30 Dec 2026).
-- Jeffrey: "i want to have all interviews, questions , and exams online".
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej). A deploy does not run it. Safe to run twice:
-- an exam that already has questions, or a script already on file, is left as it is.
--
-- The papers are R46 General IQ Test (Blue and Yellow, August 2025) and Schedule of Footings F2, from HR's Drive.
-- They had no answer key. The key here was worked out and compared with papers HR had marked. What differs:
--   * Blue 5 asked for "TEAM", which has no right choice (M has no number). It asks for "TEAR" here, with new choices.
--   * Blue 14 had one wrong letter (O for U). Blue 10 lacked the word "many". Yellow 3 now says who is shorter than D.
--   * Blue 19 is R and Yellow 19 is U. Some papers were marked with another answer.
-- Not here: Schedule of Footings CF2. Its paper was not found.
-- The three interview scripts are new, for HR to edit.

update public.docs set data = data || jsonb_build_object('timeMin', 45, 'maxScore', 20, 'items', $j$[
 {
  "q": "If all project engineers are organized, and some organized people are not engineers, which is true?",
  "opts": [
   "All organized people are engineers.",
   "Some engineers may not be organized.",
   "Some organized people are not engineers.",
   "None of the above"
  ],
  "a": 2,
  "c": "Logical Reasoning"
 },
 {
  "q": "Which number completes the series: 5, 10, 20, 40, __?",
  "opts": [
   "45",
   "60",
   "70",
   "80"
  ],
  "a": 3,
  "c": "Logical Reasoning"
 },
 {
  "q": "A is older than B, B is older than C, D is older than A. Who is the youngest?",
  "opts": [
   "A",
   "B",
   "C",
   "D"
  ],
  "a": 2,
  "c": "Logical Reasoning"
 },
 {
  "q": "Which figure comes next?",
  "opts": [
   "One triangle",
   "One circle",
   "Two triangles",
   "None"
  ],
  "a": 1,
  "c": "Logical Reasoning",
  "img": "exam-art/iq-blue-4.svg"
 },
 {
  "q": "If “SITE” = 4937, and “ROAD” = 2618, what is “TEAR”?",
  "opts": [
   "3718",
   "3712",
   "3721",
   "7312"
  ],
  "a": 1,
  "c": "Logical Reasoning"
 },
 {
  "q": "A worker earns Php 550/day. How much is 22 days?",
  "opts": [
   "Php 11,000",
   "Php 11,500",
   "Php 12,100",
   "Php 12,500"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "12 is what percent of 48?",
  "opts": [
   "15%",
   "20%",
   "25%",
   "30%"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "Solve: (25 x 3) / 5 = ?",
  "opts": [
   "10",
   "12",
   "15",
   "20"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "The ratio of male to female employees is 7:5. If there are 70 male employees, how many females?",
  "opts": [
   "40",
   "45",
   "50",
   "55"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "A jeepney left with 12 passengers. At the next stop, 8 got on and 5 got off. How many are inside?",
  "opts": [
   "14",
   "15",
   "16",
   "17"
  ],
  "a": 1,
  "c": "Numerical Ability"
 },
 {
  "q": "Choose the synonym of PROMPT:",
  "opts": [
   "Late",
   "Quick",
   "Lazy",
   "Forgetful"
  ],
  "a": 1,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Choose the antonym of SCARCE:",
  "opts": [
   "Rare",
   "Few",
   "Abundant",
   "Limited"
  ],
  "a": 2,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which word does NOT belong?",
  "opts": [
   "Cement",
   "Gravel",
   "Sand",
   "Paint"
  ],
  "a": 3,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Rearrange the letters to form a word: S T O C R U N I T O C N",
  "opts": [
   "CONSTRUCTION",
   "CONTRACTS",
   "TRACTION",
   "COST UNIT"
  ],
  "a": 0,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which sentence is correct?",
  "opts": [
   "She don’t want to attend the meeting.",
   "He doesn’t agree with the plan.",
   "They was assigned in the site.",
   "The workers is waiting outside."
  ],
  "a": 1,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which shape is different?",
  "opts": [
   "White square",
   "Red triangle",
   "Black circle",
   "Black square"
  ],
  "a": 1,
  "c": "Abstract / Pattern Recognition",
  "img": "exam-art/iq-blue-16.svg"
 },
 {
  "q": "Find the odd number: 2, 4, 6, 9, 12",
  "opts": [
   "2",
   "6",
   "9",
   "12"
  ],
  "a": 2,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "If CAT = DBU, then DOG = ?",
  "opts": [
   "EPH",
   "EPG",
   "DPF",
   "EOH"
  ],
  "a": 0,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "Which comes next in the sequence: Z, X, V, T, __?",
  "opts": [
   "S",
   "R",
   "Q",
   "P"
  ],
  "a": 1,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "A cube has 6 sides. If 3 sides are painted green, 2 sides are painted blue, how many sides are left unpainted?",
  "opts": [
   "0",
   "1",
   "2",
   "3"
  ],
  "a": 1,
  "c": "Abstract / Pattern Recognition"
 }
]$j$::jsonb, 'written', $j$[]$j$::jsonb)
 where collection = 'exams' and id = 'x_68vzztqfd1e' and jsonb_array_length(coalesce(data->'items', '[]')) = 0 and jsonb_array_length(coalesce(data->'written', '[]')) = 0;

update public.docs set data = data || jsonb_build_object('timeMin', 45, 'maxScore', 20, 'items', $j$[
 {
  "q": "If all engineers are diligent, and some diligent people are not hardworking, what can we conclude?",
  "opts": [
   "All hardworking people are engineers.",
   "Some engineers may not be hardworking.",
   "All diligent people are hardworking.",
   "None of the above"
  ],
  "a": 1,
  "c": "Logical Reasoning"
 },
 {
  "q": "Which number completes the series: 2, 4, 8, 16, __?",
  "opts": [
   "24",
   "30",
   "32",
   "36"
  ],
  "a": 2,
  "c": "Logical Reasoning"
 },
 {
  "q": "A is taller than B, B is taller than C, but A is shorter than D. Who is the tallest?",
  "opts": [
   "A",
   "B",
   "C",
   "D"
  ],
  "a": 3,
  "c": "Logical Reasoning"
 },
 {
  "q": "Which figure comes next?",
  "opts": [
   "White square",
   "Black square",
   "Both",
   "None"
  ],
  "a": 0,
  "c": "Logical Reasoning",
  "img": "exam-art/iq-yellow-4.svg"
 },
 {
  "q": "If “BUILD” is coded as 23947, and “ROAD” is coded as 5861, what is the code for “LABOR”?",
  "opts": [
   "49185",
   "46285",
   "14985",
   "48195"
  ],
  "a": 1,
  "c": "Logical Reasoning"
 },
 {
  "q": "A worker earns Php 450 per day. How much does he earn in 15 days?",
  "opts": [
   "Php 6,350",
   "Php 6,750",
   "Php 7,250",
   "Php 6,550"
  ],
  "a": 1,
  "c": "Numerical Ability"
 },
 {
  "q": "What is 25% of 480?",
  "opts": [
   "110",
   "115",
   "120",
   "125"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "Solve: (15 x 4) / 6 = ?",
  "opts": [
   "5",
   "10",
   "15",
   "20"
  ],
  "a": 1,
  "c": "Numerical Ability"
 },
 {
  "q": "The ratio of engineers to admin staff in a company is 3:2. If there are 60 engineers, how many admin staff are there?",
  "opts": [
   "20",
   "30",
   "40",
   "45"
  ],
  "a": 2,
  "c": "Numerical Ability"
 },
 {
  "q": "A jeepney has 16 passengers. At the next stop, 5 get off and 9 get on. How many passengers are now inside?",
  "opts": [
   "18",
   "20",
   "21",
   "22"
  ],
  "a": 1,
  "c": "Numerical Ability"
 },
 {
  "q": "Choose the synonym of ADEPT:",
  "opts": [
   "Skilled",
   "Lazy",
   "Weak",
   "Untrained"
  ],
  "a": 0,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Choose the antonym of TRANSPARENT:",
  "opts": [
   "Clear",
   "Obvious",
   "Opaque",
   "Visible"
  ],
  "a": 2,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which does not belong?",
  "opts": [
   "Hammer",
   "Screwdriver",
   "Wrench",
   "Paper"
  ],
  "a": 3,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Rearrange the letters to form a meaningful word: R E C T A N",
  "opts": [
   "CRANE",
   "NECTAR",
   "CATER",
   "TRACE"
  ],
  "a": 1,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which sentence is grammatically correct?",
  "opts": [
   "She don’t know the answer.",
   "He don’t like the plan.",
   "They are going to the site tomorrow.",
   "The staffs is working hard."
  ],
  "a": 2,
  "c": "Verbal Reasoning"
 },
 {
  "q": "Which shape is different?",
  "opts": [
   "Black square",
   "Red triangle",
   "White circle",
   "White square"
  ],
  "a": 1,
  "c": "Abstract / Pattern Recognition",
  "img": "exam-art/iq-yellow-16.svg"
 },
 {
  "q": "Find the odd number: 3, 5, 7, 9, 11",
  "opts": [
   "3",
   "7",
   "9",
   "11"
  ],
  "a": 2,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "If MONDAY is coded as NPOEBZ, how is FRIDAY coded?",
  "opts": [
   "GSJEBZ",
   "GSIEBZ",
   "HSHDBZ",
   "GRIACZ"
  ],
  "a": 0,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "Which comes next in the sequence: A, C, F, J, O, __?",
  "opts": [
   "S",
   "T",
   "U",
   "V"
  ],
  "a": 2,
  "c": "Abstract / Pattern Recognition"
 },
 {
  "q": "A cube has 6 sides. If 2 sides are painted red, 2 sides are painted blue, and the remaining sides are painted yellow, how many sides are yellow?",
  "opts": [
   "1",
   "2",
   "3",
   "4"
  ],
  "a": 1,
  "c": "Abstract / Pattern Recognition"
 }
]$j$::jsonb, 'written', $j$[]$j$::jsonb)
 where collection = 'exams' and id = 'x_mc2kbiquc8l' and jsonb_array_length(coalesce(data->'items', '[]')) = 0 and jsonb_array_length(coalesce(data->'written', '[]')) = 0;

update public.docs set data = data || jsonb_build_object('timeMin', 45, 'maxScore', 9, 'items', $j$[]$j$::jsonb, 'written', $j$[
 {
  "q": "Look at footing F2 in the schedule. Compute the volume of concrete in cubic meters. Show your computation.",
  "model": "2.80 × 2.80 × 0.45 = 3.53 cu m",
  "pts": 3,
  "img": "exam-art/footings-f2.svg"
 },
 {
  "q": "For footing F2, compute the formworks in square meters. Show your computation.",
  "model": "4 sides × 2.80 × 0.45 = 5.04 sq m",
  "pts": 3,
  "img": "exam-art/footings-f2.svg"
 },
 {
  "q": "For footing F2, compute the number of rebars and the cut length. Show your computation.",
  "model": "2.80 / 0.175 = 16 each way × 2 = 32 pcs of 20 mm. Cut length: 2.80 m less the concrete cover on both ends.",
  "pts": 3,
  "img": "exam-art/footings-f2.svg"
 }
]$j$::jsonb)
 where collection = 'exams' and id = 'x_lsgedr6v7zv' and jsonb_array_length(coalesce(data->'items', '[]')) = 0 and jsonb_array_length(coalesce(data->'written', '[]')) = 0;

insert into public.docs (collection, id, data) values ('exams', 'ccdg_driver-operator', $j${
 "id": "ccdg_driver-operator",
 "kind": "guide",
 "title": "Driver / Equipment Operator — initial interview (new, HR to check)",
 "dept": "Motorpool",
 "items": [
  {
   "c": "Screening",
   "q": "Tell me about yourself and your work experience."
  },
  {
   "c": "Screening",
   "q": "What do you know about this company and this role?"
  },
  {
   "c": "Screening",
   "q": "How do you handle pressure or urgent deadlines?"
  },
  {
   "c": "Screening",
   "q": "What are your strengths and areas of improvement?"
  },
  {
   "c": "Screening",
   "q": "Why did you leave your previous job?"
  },
  {
   "c": "Role",
   "q": "What license do you hold, with which restriction codes, and until when is it valid?"
  },
  {
   "c": "Role",
   "q": "Which vehicles or equipment have you operated, and for how many years?"
  },
  {
   "c": "Role",
   "q": "What do you check on the unit before you start work each day?"
  },
  {
   "c": "Role",
   "q": "What do you do when the unit breaks down on the road or on site?"
  },
  {
   "c": "Role",
   "q": "How do you work safely near people, trenches and power lines?"
  },
  {
   "c": "Role",
   "q": "Have you had an accident or a violation? What happened, and what did you change after?"
  },
  {
   "c": "Terms",
   "q": "Are you willing to be assigned to any project location?"
  },
  {
   "c": "Terms",
   "q": "If ever you get hired, when would be the earliest possible time you can start?"
  },
  {
   "c": "Terms",
   "q": "Salary expectation?"
  }
 ]
}$j$::jsonb)
on conflict (collection, id) do nothing;

insert into public.docs (collection, id, data) values ('exams', 'ccdg_site-worker', $j${
 "id": "ccdg_site-worker",
 "kind": "guide",
 "title": "Site Worker (labor, mason, carpenter, painter) — initial interview (new, HR to check)",
 "dept": "Site",
 "items": [
  {
   "c": "Screening",
   "q": "Tell me about yourself and your work experience."
  },
  {
   "c": "Screening",
   "q": "What do you know about this company and this role?"
  },
  {
   "c": "Screening",
   "q": "How do you handle pressure or urgent deadlines?"
  },
  {
   "c": "Screening",
   "q": "What are your strengths and areas of improvement?"
  },
  {
   "c": "Screening",
   "q": "Why did you leave your previous job?"
  },
  {
   "c": "Role",
   "q": "What work can you do on your own, without someone guiding you?"
  },
  {
   "c": "Role",
   "q": "Tell me about the last project you worked on. What was your part in it?"
  },
  {
   "c": "Role",
   "q": "What PPE do you wear, and for which work?"
  },
  {
   "c": "Role",
   "q": "What do you do if you see something unsafe on site?"
  },
  {
   "c": "Role",
   "q": "If the foreman says your work has to be redone, what do you do?"
  },
  {
   "c": "Role",
   "q": "Who was your last foreman or contractor, and may we call them?"
  },
  {
   "c": "Terms",
   "q": "Are you willing to be assigned to any project location?"
  },
  {
   "c": "Terms",
   "q": "If ever you get hired, when would be the earliest possible time you can start?"
  },
  {
   "c": "Terms",
   "q": "Salary expectation?"
  }
 ]
}$j$::jsonb)
on conflict (collection, id) do nothing;

insert into public.docs (collection, id, data) values ('exams', 'ccdg_office-engineer', $j${
 "id": "ccdg_office-engineer",
 "kind": "guide",
 "title": "Office Engineer — initial interview (new, HR to check)",
 "dept": "Technical",
 "items": [
  {
   "c": "Screening",
   "q": "Tell me about yourself and your work experience."
  },
  {
   "c": "Screening",
   "q": "What do you know about this company and this role?"
  },
  {
   "c": "Screening",
   "q": "How do you handle pressure or urgent deadlines?"
  },
  {
   "c": "Screening",
   "q": "What are your strengths and areas of improvement?"
  },
  {
   "c": "Screening",
   "q": "Why did you leave your previous job?"
  },
  {
   "c": "Role",
   "q": "What are the primary duties and responsibilities of an Office Engineer?"
  },
  {
   "c": "Role",
   "q": "How do you prepare a quantity take-off from the plans, and how do you check it?"
  },
  {
   "c": "Role",
   "q": "Which documents have you prepared for a government project billing?"
  },
  {
   "c": "Role",
   "q": "What do you do when the site’s accomplishment and your own figures do not match?"
  },
  {
   "c": "Role",
   "q": "Which software do you use for plans, estimates and schedules?"
  },
  {
   "c": "Role",
   "q": "How do you keep track of variation orders and revised plans?"
  },
  {
   "c": "Terms",
   "q": "Are you willing to be assigned to any project location?"
  },
  {
   "c": "Terms",
   "q": "If ever you get hired, when would be the earliest possible time you can start?"
  },
  {
   "c": "Terms",
   "q": "Salary expectation?"
  }
 ]
}$j$::jsonb)
on conflict (collection, id) do nothing;
