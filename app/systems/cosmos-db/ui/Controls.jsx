'use client'

import { useId, useRef, useState } from 'react'
import FormDialog from '@/components/FormDialog'
import { ListHead, SettingsButton, Tabs, Tip, useFields } from '@/components/simulator/bits'
import * as S from '../engine/index.js'
import { cx } from './cx.js'
import MultiSelect from './MultiSelect.jsx'

const DEFAULT_STUDENT = '20410877'
const DEFAULT_COURSE = 'Data Structures'
const COST_FIELDS = [
  ['insertBase', 'Insert base', 0.1], ['insertPerIndex', 'Per extra index', 0.1], ['pointRead', 'Point read', 0.1],
  ['queryBase', 'Query base / partition', 0.1], ['perKeyExamined', 'Per key examined', 0.001], ['perDocExamined', 'Per doc examined', 0.001],
]

const toInt = (value) => Number.parseInt(value, 10)

/** actions: { insert, bulk, read, addIndex, addSuggestedIndexes, setCost, error } from the Simulator. */
export default function Controls({ coll, costModel, actions }) {
  const [tab, setTab] = useState('insert')
  const ids = useId()
  const dl = (field) => `${ids}-dl-${field}`
  const disabled = !coll
  const shared = { coll, actions, disabled, dl }

  const tabs = [
    { id: 'insert', label: 'Insert', content: <InsertTab {...shared} /> },
    { id: 'bulk', label: 'Bulk', content: <BulkTab {...shared} /> },
    { id: 'read', label: 'Read', content: <ReadTab {...shared} /> },
    { id: 'indexes', label: 'Indexes', content: <IndexesTab {...shared} /> },
    { id: 'cost', label: 'Cost', content: <CostTab costModel={costModel} actions={actions} /> },
  ]

  return (
    <aside className={cx('panel', 'controls')} aria-label="Operations">
      <Tabs label="Operation type" tabs={tabs} selected={tab} onSelect={setTab} />
      {/* Suggestions for the Insert and Bulk inputs: students already stored, and every course name. */}
      <datalist id={dl('studentId')}>
        {coll && S.distinctValues(coll, 'studentId', 100).map((v) => <option key={v} value={v} />)}
      </datalist>
      <datalist id={dl('courseName')}>
        {S.COURSE_NAMES.map((v) => <option key={v} value={v} />)}
      </datalist>
    </aside>
  )
}

const NeedsCollection = ({ disabled }) => (disabled ? <p className={cx('needs-collection-msg')}>Create the collection first.</p> : null)

// ---------------------------------------------------------------------------
// Insert one
// ---------------------------------------------------------------------------

function InsertTab({ coll, actions, disabled, dl }) {
  const [form, setForm] = useState({ studentId: DEFAULT_STUDENT, courseName: DEFAULT_COURSE, status: 'ENROLLED' })
  const built = S.buildDoc(form)
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) })

  function onSubmit(event) {
    event.preventDefault()
    if (!built.ok) actions.error('Insert rejected', built.error)
    else actions.insert(built.doc)
  }

  function onRandom() {
    const rand = S.makeRandom(Date.now())
    const courses = S.distinctValues(coll, 'courseName', 50)
    setForm({
      studentId: S.studentIdFrom(rand),
      courseName: courses.length && rand.next() < 0.5 ? courses[rand.int(courses.length)] : S.courseNameFrom(rand),
      status: S.STATUSES[rand.int(S.STATUSES.length)],
    })
  }

  return (
    <>
      <NeedsCollection disabled={disabled} />
      <form onSubmit={onSubmit}>
        <fieldset disabled={disabled}>
          <legend className={cx('sr-only')}>Insert one document</legend>
          <label>studentId <input list={dl('studentId')} required autoComplete="off" {...field('studentId')} /></label>
          <label>courseName <input list={dl('courseName')} required autoComplete="off" {...field('courseName')} /></label>
          <label>status
            <select {...field('status')}>{S.STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
          </label>
          <div className={cx('doc-preview')}>
            <span className={cx('doc-preview-label')}>Document to insert</span>
            <pre>{built.ok ? JSON.stringify(built.doc, null, 2) : built.error}</pre>
          </div>
          <div className={cx('row')}>
            <button type="submit" className={cx('btn', 'small', 'primary')}>Insert</button>
            <button type="button" className={cx('btn', 'small')} onClick={onRandom}>Random values</button>
          </div>
        </fieldset>
      </form>
    </>
  )
}

// ---------------------------------------------------------------------------
// Bulk
// ---------------------------------------------------------------------------

/** The rate the 429 check uses: a label, a number and its unit on one line. */
function RateField({ label, unit, tip, rate, onChange }) {
  return (
    <label className={cx('inline-field')}>
      <span className={cx('label-row')}>{label} <Tip about={label} text={tip} /></span>
      <span><input type="number" min="1" max={S.MAX_RATE} required value={rate} onChange={(e) => onChange(e.target.value)} /> {unit}</span>
    </label>
  )
}

function BulkTab({ actions, disabled, dl }) {
  const [rate, setRate] = useState(String(S.DEFAULT_RATES.bulk))
  const [f, setF] = useState({
    courseName: DEFAULT_COURSE, courseStudents: '2000',
    studentId: DEFAULT_STUDENT, studentCourses: '50',
    bothStudents: '100', bothCourses: '20',
  })
  const [editing, setEditing] = useState(null) // 'courseName' or 'studentId'
  const seed = useRef(100)
  const nextSeed = () => ++seed.current
  const count = (name, unit, max = S.MAX_GENERATED, label) => (
    <label><input type="number" aria-label={label} min={1} max={max} value={f[name]} onChange={(e) => setF({ ...f, [name]: e.target.value })} /> {unit}</label>
  )

  const presets = {
    course() {
      const students = toInt(f.courseStudents)
      actions.bulk(`enroll ${students} students in one course`,
        S.enrollOneCourse({ courseName: f.courseName, students, seed: nextSeed() }), rate)
    },
    student() {
      const courses = toInt(f.studentCourses)
      actions.bulk(`enroll one student in ${courses} courses`,
        S.enrollOneStudent({ studentId: f.studentId, courses, seed: nextSeed() }), rate)
    },
    both() {
      const students = toInt(f.bothStudents)
      const courses = toInt(f.bothCourses)
      actions.bulk(`enroll ${students} students x ${courses} courses`,
        S.enrollStudentsInCourses({ students, courses, seed: nextSeed() }), rate)
    },
  }

  /** setting: the field the gear edits, if the scenario has one. */
  const card = (name, title, tip, counts, setting) => (
    <div className={cx('preset-card', 'client-card')}>
      <div className={cx('client-head')}>
        <span className={cx('client-title')}>
          <h3>{title}</h3>
          {setting && <SettingsButton about={title} summary={`${setting}: ${f[setting]}`} onClick={() => setEditing(setting)} />}
        </span>
        <Tip about={title} text={tip} />
      </div>
      <div className={cx('send-row')}>
        <button type="button" className={cx('btn', 'small', 'primary')} aria-label={`Run ${title}`} onClick={presets[name]}>Run</button>
        {counts}
      </div>
    </div>
  )

  return (
    <>
      <NeedsCollection disabled={disabled} />
      <fieldset disabled={disabled}>
        <legend className={cx('sr-only')}>Bulk enrollment scenarios</legend>
        <RateField label="Write rate" unit="docs/s" rate={rate} onChange={setRate}
          tip="Docs per second the job sends. If the busiest partition's share costs more RU/s than its budget, it returns 429s." />
        {card('course', 'Fill one course', 'N random students enroll in one course (random status each). The gear sets the course.',
          count('courseStudents', 'students'), 'courseName')}
        {card('student', 'One student, many courses', `One student enrolls in N random courses, up to all ${S.COURSE_NAMES.length} (random status each). The gear sets the student.`,
          count('studentCourses', 'courses', S.COURSE_NAMES.length), 'studentId')}
        {card('both', 'Students × courses', `N random students × M random courses (up to ${S.COURSE_NAMES.length}): one doc for every pair (max 5,000 docs).`,
          <>{count('bothStudents', '×', undefined, 'Students')}{count('bothCourses', '', S.COURSE_NAMES.length, 'Courses')}</>)}
      </fieldset>
      {editing && (
        <BulkSetting name={editing} value={f[editing]} list={dl(editing)} onSave={(value) => setF({ ...f, [editing]: value })} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

/** The course or student a bulk scenario writes to. */
function BulkSetting({ name, value, list, onSave, onClose }) {
  const [form, field] = useFields({ value })
  const text = name === 'courseName'
    ? { title: 'Fill one course', description: 'Every document gets this course.' }
    : { title: 'One student, many courses', description: 'Every document gets this student.' }
  return (
    <FormDialog {...text} submitLabel="Save" onSubmit={() => onSave(form.value.trim())} onClose={onClose}>
      <label>{name} <input list={list} required autoComplete="off" {...field('value')} /></label>
    </FormDialog>
  )
}

// ---------------------------------------------------------------------------
// Read: presets + condition builder
// ---------------------------------------------------------------------------

const CLOSE_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
)

const PRESET_BUTTONS = [
  ['student', 'studentId'], ['student-course', 'studentId + courseName'], ['course', 'courseName'],
  ['student-courses', 'studentId + courseName $in'], ['id', '_id only (trap)'], ['id-shard', '_id + shard key'],
]

function ReadTab({ coll, actions, disabled }) {
  const ids = useId()
  const nextKey = useRef(1)
  const submitRef = useRef(null)
  const [rate, setRate] = useState(String(S.DEFAULT_RATES.read))
  const [conditions, setConditions] = useState([{ key: 0, field: 'studentId', values: [] }])

  const newRow = (field = 'studentId', values = []) => ({ key: nextKey.current++, field, values })
  const update = (key, change) => setConditions(conditions.map((c) => (c.key === key ? { ...c, ...change } : c)))

  /** What the Values picker offers: the fixed statuses, or every distinct value in the collection. */
  const valueOptions = (field) => (field === 'status' ? S.STATUSES : coll ? S.distinctValues(coll, field, Infinity) : [])

  const cond = (field, ...values) => ({ field, values })
  const presets = {
    student: (d) => [cond('studentId', d.studentId)],
    'student-course': (d) => [cond('studentId', d.studentId), cond('courseName', d.courseName)],
    course: (d) => [cond('courseName', d.courseName)],
    id: (d) => [cond('_id', d._id)],
    'id-shard': (d) => {
      const key = coll.shardKey
      return key && key !== '_id' ? [cond('_id', d._id), cond(key, d[key])] : [cond('_id', d._id)]
    },
    'student-courses': (d) => {
      const courses = [...S.allDocs(coll)].filter((x) => x.studentId === d.studentId).map((x) => x.courseName)
      return [cond('studentId', d.studentId), cond('courseName', ...courses.slice(0, 3))]
    },
  }

  function onPreset(name) {
    const docs = [...S.allDocs(coll)]
    if (!docs.length) return actions.error('No data yet', 'Insert some documents first, so presets can pick real values.')
    const doc = docs[Math.floor(Math.random() * docs.length)]
    setConditions(presets[name](doc).map((c) => newRow(c.field, c.values)))
    submitRef.current?.focus()
  }

  function onSubmit(event) {
    event.preventDefault()
    actions.read(conditions.map(({ field, values }) => ({ field, values })), rate)
  }

  return (
    <>
      <NeedsCollection disabled={disabled} />
      <fieldset disabled={disabled}>
        <legend><span className={cx('label-row')}>Presets <Tip about="Presets" text="Fill the filter builder with values taken from your data." /></span></legend>
        <div className={cx('chip-grid')}>
          {PRESET_BUTTONS.map(([name, label]) => (
            <button key={name} type="button" className={cx('chip')} onClick={() => onPreset(name)}>{label}</button>
          ))}
        </div>
      </fieldset>
      <form onSubmit={onSubmit}>
        <fieldset disabled={disabled}>
          <legend>
            <span className={cx('label-row')}>Filter builder{' '}
              <Tip about="Filter builder" text="Pick values from the list, or type one and press Enter. One value is an exact match; several match any of them ($in)." />
            </span>
          </legend>
          {conditions.map((c) => {
            const labelId = `${ids}-values-${c.key}`
            return (
              <div key={c.key} className={cx('condition')}>
                <label>Field
                  <select value={c.field} onChange={(e) => update(c.key, { field: e.target.value, values: [] })}>
                    {S.FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </label>
                <div className={cx('c-values')}>
                  <span className={cx('c-values-label')} id={labelId}>Values</span>
                  <MultiSelect
                    labelId={labelId}
                    values={c.values}
                    onChange={(values) => update(c.key, { values })}
                    getOptions={() => valueOptions(c.field)}
                    disabled={disabled}
                  />
                </div>
                <button
                  type="button"
                  className={cx('btn', 'remove')}
                  aria-label="Remove condition"
                  title="Remove condition"
                  onClick={() => setConditions(conditions.filter((x) => x.key !== c.key))}
                >
                  {CLOSE_ICON}
                </button>
              </div>
            )
          })}
          <RateField label="Query rate" unit="queries/s" tip="Queries per second, for the 429 check." rate={rate} onChange={setRate} />
          <div className={cx('row')}>
            <button type="button" className={cx('btn', 'small')} onClick={() => setConditions([...conditions, newRow()])}>+ Condition</button>
            <button ref={submitRef} type="submit" className={cx('btn', 'small', 'primary')}>Run find()</button>
          </div>
        </fieldset>
      </form>
    </>
  )
}

// ---------------------------------------------------------------------------
// Indexes + cost model
// ---------------------------------------------------------------------------

function IndexesTab({ coll, actions, disabled }) {
  const [adding, setAdding] = useState(false)
  return (
    <>
      <NeedsCollection disabled={disabled} />
      <fieldset disabled={disabled}>
        <legend className={cx('sr-only')}>Indexes</legend>
        <ListHead title="Indexes" count={coll?.indexes.length ?? 0} addLabel="Add index" onAdd={() => setAdding(true)} />
        {coll && (
          <ul className={cx('index-list')}>
            {coll.indexes.map((i) => <li key={i.name}><code>{i.name}</code><span className={cx('pill')}>{i.kind}</span></li>)}
          </ul>
        )}
        <div className={cx('row')}>
          <button type="button" className={cx('btn', 'small')} onClick={actions.addSuggestedIndexes}>Add suggested indexes</button>
          <Tip
            about="Add suggested indexes"
            text="Adds {studentId, courseName}, which serves reads by student or by student and course, and {courseName}, which serves reads by course. Indexes the shard key already covers are skipped."
          />
        </div>
      </fieldset>
      {adding && <AddIndex actions={actions} onClose={() => setAdding(false)} />}
    </>
  )
}

function AddIndex({ actions, onClose }) {
  const [form, field] = useFields({ 1: '', 2: '', 3: '', 4: '' })
  const onSubmit = () => actions.addIndex(Object.values(form).filter(Boolean))
  return (
    <FormDialog
      title="Add an index" description="Field order matters: an index only helps filters that include its first field."
      submitLabel="Add index" onSubmit={onSubmit} onClose={onClose}
    >
      {Object.keys(form).map((n) => (
        <label key={n}>{n === '1' ? 'First field' : `Field ${n} (optional)`}
          <select required={n === '1'} {...field(n)}>
            <option value="">-</option>
            {S.FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
      ))}
    </FormDialog>
  )
}

function CostTab({ costModel, actions }) {
  // Uncontrolled inputs, applied on change-and-leave like the original: a half-typed number never applies.
  function onBlur(event, key) {
    const value = Number.parseFloat(event.target.value)
    if (!(value >= 0)) { event.target.value = costModel[key]; return }
    actions.setCost(key, value)
  }

  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <div className={cx('list-head', 'cost-title')}>
        <h3>Cost model (RU)</h3>
        <Tip
          about="Cost model"
          text="Teaching numbers, not measured charges. With the defaults, an _id lookup costs about 3 RU and scanning 3,000 docs about 93 RU. Real charges depend on item size, indexing and the query. Changes apply to future operations."
        />
      </div>
      <fieldset>
        <legend className={cx('sr-only')}>RU cost per operation</legend>
        <div className={cx('grid2')}>
          {COST_FIELDS.map(([key, label, step]) => (
            <label key={key}>{label}
              <input type="number" step={step} min="0" defaultValue={costModel[key]} onBlur={(e) => onBlur(e, key)} />
            </label>
          ))}
        </div>
      </fieldset>
    </form>
  )
}
