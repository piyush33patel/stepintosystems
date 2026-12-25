// Seeded data generator for the three bulk enrollment scenarios.
// Same seed => same docs, so runs are repeatable.

import { buildDoc } from './collection.js'

export const MAX_GENERATED = 5000
export const DEFAULT_STATUS_MIX = Object.freeze({ ENROLLED: 50, COMPLETED: 30, DROPPED: 20 })

export function makeRandom(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n) => Math.floor(next() * n)
  const weighted = (weights) => {
    const entries = Object.entries(weights).filter(([, w]) => w > 0)
    const total = entries.reduce((sum, [, w]) => sum + w, 0)
    let roll = next() * total
    for (const [key, w] of entries) {
      roll -= w
      if (roll < 0) return key
    }
    return entries[entries.length - 1][0]
  }
  return { next, int, weighted }
}

/** Student ids are strings of 8 digits, such as "20410877": 90 million possible values. */
export const studentIdFrom = (rand) => String(10000000 + rand.int(90000000))

/** Real course names: the few-values field. A school has about this many courses. */
export const COURSE_NAMES = Object.freeze([
  'Introduction to Programming', 'Data Structures', 'Algorithms', 'Operating Systems', 'Computer Networks',
  'Database Systems', 'Compilers', 'Computer Architecture', 'Distributed Systems', 'Machine Learning',
  'Artificial Intelligence', 'Computer Graphics', 'Software Engineering', 'Computer Security', 'Theory of Computation',
  'Discrete Mathematics', 'Calculus I', 'Calculus II', 'Multivariable Calculus', 'Linear Algebra',
  'Differential Equations', 'Probability', 'Statistics', 'Real Analysis', 'Abstract Algebra',
  'Number Theory', 'Numerical Methods', 'Topology', 'Complex Analysis', 'Combinatorics',
  'Classical Mechanics', 'Electricity and Magnetism', 'Thermodynamics', 'Quantum Mechanics', 'Optics',
  'Astrophysics', 'Fluid Mechanics', 'Solid State Physics', 'General Chemistry', 'Organic Chemistry',
  'Physical Chemistry', 'Biochemistry', 'Analytical Chemistry', 'Inorganic Chemistry', 'Cell Biology',
  'Genetics', 'Molecular Biology', 'Microbiology', 'Ecology', 'Evolutionary Biology',
  'Human Anatomy', 'Physiology', 'Neuroscience', 'Immunology', 'Pharmacology',
  'Microeconomics', 'Macroeconomics', 'Econometrics', 'Game Theory', 'International Trade',
  'Financial Accounting', 'Corporate Finance', 'Marketing', 'Operations Management', 'Business Law',
  'Introduction to Psychology', 'Cognitive Psychology', 'Developmental Psychology', 'Social Psychology', 'Introduction to Sociology',
  'Cultural Anthropology', 'Political Science', 'International Relations', 'Constitutional Law', 'Criminal Law',
  'World History', 'Ancient Civilizations', 'Medieval History', 'Modern European History', 'History of Science',
  'Introduction to Philosophy', 'Ethics', 'Logic', 'Philosophy of Mind', 'Linguistics',
  'English Composition', 'Creative Writing', 'Shakespeare', 'World Literature', 'Poetry',
  'Art History', 'Drawing', 'Music Theory', 'Film Studies', 'Architecture',
  'Physical Geography', 'Environmental Science', 'Climate Science', 'Geology', 'Public Health',
])

export const courseNameFrom = (rand) => COURSE_NAMES[rand.int(COURSE_NAMES.length)]

function uniqueIds(count, factory, rand) {
  const ids = new Set()
  while (ids.size < count) ids.add(factory(rand))
  return [...ids]
}

const randomStatus = (rand) => rand.weighted(DEFAULT_STATUS_MIX)
const fmt = (n) => n.toLocaleString('en-US')
const fail = (error) => ({ ok: false, error, docs: [], notes: [] })

function makeDoc(studentId, courseName, status) {
  return buildDoc({ studentId, courseName, status }).doc
}

/** null when `value` is a whole number from 1 to `max`, else the error message. */
function countError(label, value, max = MAX_GENERATED) {
  const ok = Number.isInteger(value) && value >= 1 && value <= max
  return ok ? null : `${label} must be a whole number from 1 to ${fmt(max)}.`
}

/** N random students enroll in one course (random status each). */
export function enrollOneCourse({ courseName, students, seed }) {
  const course = String(courseName ?? '').trim()
  if (!course) return fail('courseName is required.')
  const error = countError('Unique students', students)
  if (error) return fail(error)
  const rand = makeRandom(seed)
  const docs = uniqueIds(students, studentIdFrom, rand).map((student) => makeDoc(student, course, randomStatus(rand)))
  return { ok: true, docs, notes: [`${fmt(docs.length)} random students enroll in course ${course}.`] }
}

/** One student enrolls in N random courses (random status each). */
export function enrollOneStudent({ studentId, courses, seed }) {
  const student = String(studentId ?? '').trim()
  if (!student) return fail('studentId is required.')
  const error = countError('Unique courses', courses, COURSE_NAMES.length)
  if (error) return fail(error)
  const rand = makeRandom(seed)
  const docs = uniqueIds(courses, courseNameFrom, rand).map((course) => makeDoc(student, course, randomStatus(rand)))
  return { ok: true, docs, notes: [`Student ${student} enrolls in ${fmt(docs.length)} random courses.`] }
}

/** N random students x M random courses: one doc for EVERY pair. */
export function enrollStudentsInCourses({ students, courses, seed }) {
  const error = countError('Unique students', students) || countError('Unique courses', courses, COURSE_NAMES.length)
  if (error) return fail(error)
  const total = students * courses
  if (total > MAX_GENERATED) {
    return fail(`${fmt(students)} students x ${fmt(courses)} courses = ${fmt(total)} docs; the limit is ${fmt(MAX_GENERATED)} per run.`)
  }
  const rand = makeRandom(seed)
  const studentIds = uniqueIds(students, studentIdFrom, rand)
  const courseNames = uniqueIds(courses, courseNameFrom, rand)
  const docs = studentIds.flatMap((student) => courseNames.map((course) => makeDoc(student, course, randomStatus(rand))))
  return { ok: true, docs, notes: [`${fmt(students)} students x ${fmt(courses)} courses = ${fmt(docs.length)} docs (every pair).`] }
}
