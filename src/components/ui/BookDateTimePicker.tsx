import * as React from "react"
import { Calendar } from "@/components/ui/calendar"
import { getOpenDates, getSlots, type OpenSlot } from "@/lib/bookingApi"

export interface SlotFees { lateNightFee: number }

interface Props {
  serviceId: string
  onConfirm: (date: Date, time: string, fees: SlotFees, startsAt: string) => void
  onDateChange?: (date: Date | undefined) => void
}

const DAY_NAMES   = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

const dateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`

// ── Component ───────────────────────────────────────────────────────
export function BookDateTimePicker({ serviceId, onConfirm, onDateChange }: Props) {
  const [date,         setDate]         = React.useState<Date | undefined>()
  const [time,         setTime]         = React.useState<string | null>(null)
  const [slots,        setSlots]        = React.useState<OpenSlot[]>([])
  const [dayFull,      setDayFull]      = React.useState(false)
  const [openDates,    setOpenDates]    = React.useState<Set<string> | null>(null)
  const [loading,      setLoading]      = React.useState(false)
  const [loadError,    setLoadError]    = React.useState<string | null>(null)

  // Grey out days with nothing open. If this fails, each day still reports for itself when picked.
  React.useEffect(() => {
    let stale = false
    getOpenDates(serviceId).then(dates => { if (!stale) setOpenDates(new Set(dates)) }, () => {})
    return () => { stale = true }
  }, [serviceId])

  // Load the open times whenever the day or service changes
  React.useEffect(() => {
    if (!date) return
    let stale = false
    setLoading(true)
    setLoadError(null)
    setTime(null)
    getSlots(dateKey(date), serviceId)
      .then(r => { if (!stale) { setSlots(r.slots); setDayFull(r.dayFull) } })
      .catch((e: Error) => { if (!stale) { setSlots([]); setDayFull(false); setLoadError(e.message) } })
      .finally(() => { if (!stale) setLoading(false) })
    return () => { stale = true }
  }, [date, serviceId])

  const isPast = (d: Date) => {
    const today = new Date(); today.setHours(0,0,0,0)
    return d < today
  }
  // Still tappable, so people can join the waitlist for that day
  const isUnavailable = (d: Date) => !isPast(d) && openDates !== null && !openDates.has(dateKey(d))

  function handleDateSelect(d: Date | undefined) {
    setDate(d); setTime(null); onDateChange?.(d)
  }

  const fmtDate    = (d: Date) => `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`

  return (
    <div className="w-full">

      {/* Calendar */}
      <div className="w-full flex justify-center">
        <div style={{ width: '100%', maxWidth: 320, position: 'relative' }}>
          <Calendar
            mode="single"
            selected={date}
            onSelect={handleDateSelect}
            disabled={isPast}
            modifiers={{ unavailable: isUnavailable }}
            modifiersClassNames={{ unavailable: 'opacity-30' }}
          />
        </div>
      </div>

      {/* Time slots */}
      {date && (
        <div style={{ marginTop: 56 }}>
          <p style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'rgba(245,244,240,0.3)', textAlign: 'center', marginBottom: 24 }}>
            {fmtDate(date)}
          </p>

          {loading ? (
            <p style={{ fontSize: 11, color: 'rgba(245,244,240,0.3)', textAlign: 'center', padding: '32px 0' }}>
              Checking availability...
            </p>
          ) : loadError ? (
            <p style={{ fontSize: 12, color: '#e05555', textAlign: 'center', padding: '32px 24px', lineHeight: 1.7 }}>
              {loadError}
            </p>
          ) : dayFull ? (
            <p style={{ fontSize: 12, color: 'rgba(245,244,240,0.4)', textAlign: 'center', padding: '32px 24px', lineHeight: 1.7 }}>
              This day is fully booked.<br />
              <span style={{ color: '#d4af37' }}>Join the waitlist below ↓</span>
            </p>
          ) : slots.length === 0 ? (
            <p style={{ fontSize: 12, color: 'rgba(245,244,240,0.4)', textAlign: 'center', padding: '32px 24px' }}>
              No open times this day.<br />
              <span style={{ color: '#d4af37' }}>Join the waitlist below ↓</span>
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {slots.map((s, idx) => {
                const selected = time === s.label

                return (
                  <React.Fragment key={s.label}>
                    <button
                      onClick={() => setTime(s.label)}
                      style={{
                        width: '100%', padding: '18px 20px',
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        border: 'none',
                        borderBottom: idx < slots.length - 1 ? '1px solid rgba(212,175,55,0.07)' : 'none',
                        background: selected ? 'rgba(212,175,55,0.1)' : 'transparent',
                        cursor: 'pointer',
                        transition: 'background 0.15s', outline: 'none',
                      }}
                    >
                      {/* Time label */}
                      <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: '0.06em', color: selected ? '#d4af37' : 'rgba(245,244,240,0.8)' }}>
                        {s.label}
                      </span>

                      {/* Badges */}
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {s.lateNightFee > 0 && (
                          <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', color: '#d4af37', background: 'rgba(212,175,55,0.1)', padding: '2px 6px' }}>
                            +${s.lateNightFee} Late Night
                          </span>
                        )}
                      </span>
                    </button>

                    {selected && (
                      <button
                        onClick={() => onConfirm(date, time!, { lateNightFee: s.lateNightFee }, s.startsAt)}
                        style={{ width: '100%', padding: '18px 16px', background: '#d4af37', color: '#000', border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, letterSpacing: '0.22em', textTransform: 'uppercase', outline: 'none', marginBottom: 2 }}
                      >
                        Continue — {s.label}
                        {s.lateNightFee > 0 && ` (+$${s.lateNightFee})`}
                      </button>
                    )}
                  </React.Fragment>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
