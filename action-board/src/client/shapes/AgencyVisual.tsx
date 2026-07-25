import { createContext, useContext, type ReactNode } from 'react'
import type { AgencyShape } from './AgencyShapeUtil.js'

const ink = '#182125'
const muted = '#6f7d82'
const paper = '#f8f6f0'
const road = '#4c5960'
const concrete = '#d8d8d1'
const green = '#4d8060'
const red = '#c73343'
const blue = '#2867c7'
const blueSoft = '#e8f2f8'
const gold = '#e2b84d'

const FIT_KINDS = new Set([
  'agent-token', 'anomaly-token', 'agency-marker', 'eerie-point', 'hidden-clue', 'secret-mechanism', 'hidden-camera',
  'camera', 'recorder', 'radio', 'tablet', 'file', 'flashlight', 'key', 'toolbox', 'first-aid', 'firearm', 'cover',
  'hide-zone', 'clue-unknown', 'danger', 'numbered-point', 'door-standard', 'elevator', 'streetlight', 'traffic-light', 'road-sign',
  'road-cross', 'road-t', 'road-curve', 'building-outline', 'plaza', 'parking',
])

const EmbeddedLabelsContext = createContext(true)

function Label({ value, y = 89, fill = ink, max = 7 }: { value: string; y?: number; fill?: string; max?: number }) {
  if (!useContext(EmbeddedLabelsContext)) return null
  const text = value.length > max ? `${value.slice(0, max)}…` : value
  return <text x="50" y={y} textAnchor="middle" fill={fill} fontSize="9" fontWeight="800" letterSpacing="0">{text}</text>
}

function Eye({ cx = 50, cy = 48, scale = 1, color = blue }: { cx?: number; cy?: number; scale?: number; color?: string }) {
  return <g transform={`translate(${cx} ${cy}) scale(${scale}) translate(-50 -50)`}>
    <path d="M12 50C23 31 36 23 50 23S77 31 88 50C77 69 64 77 50 77S23 69 12 50Z" fill={paper} stroke={color} strokeWidth="5" />
    <circle cx="50" cy="50" r="17" fill={color} />
    <circle cx="50" cy="50" r="8" fill={ink} />
    <circle cx="44" cy="43" r="4" fill="#fff" opacity=".92" />
    <path d="M21 50C30 39 39 34 50 34M79 50C70 61 61 66 50 66" fill="none" stroke="#fff" strokeWidth="2" opacity=".48" />
  </g>
}

function AgentToken({ label }: { label: string }) {
  return <>
    <circle cx="50" cy="50" r="46" fill="#fffaf5" stroke={ink} strokeWidth="2.5" />
    <circle cx="50" cy="50" r="41" fill="#f7e7e7" stroke={red} strokeWidth="5" />
    <path d="M50 15L82 72H18Z" fill="#fffaf5" stroke={red} strokeWidth="5" strokeLinejoin="round" />
    <path d="M50 28L68 61H32Z" fill={red} opacity=".13" />
    <circle cx="50" cy="50" r="9" fill={red} stroke="#fffaf5" strokeWidth="3" />
    <path d="M29 72H71" stroke={red} strokeWidth="4" strokeLinecap="round" />
    <Label value={label} y={91} fill={red} max={6} />
  </>
}

function AnomalyToken({ label }: { label: string }) {
  return <>
    <circle cx="50" cy="50" r="46" fill="#f5fbff" stroke={ink} strokeWidth="2.5" />
    <circle cx="50" cy="50" r="41" fill={blueSoft} stroke={blue} strokeWidth="5" />
    <Eye cy={47} scale={0.78} />
    <path d="M20 74Q50 84 80 74" fill="none" stroke={blue} strokeWidth="2" strokeDasharray="4 4" />
    <Label value={label} y={91} fill={blue} max={6} />
  </>
}

function RoadMarkings({ vertical = false }: { vertical?: boolean }) {
  return vertical
    ? <path d="M50 4V96" stroke={gold} strokeWidth="2.2" strokeDasharray="8 7" />
    : <path d="M4 50H96" stroke={gold} strokeWidth="2.2" strokeDasharray="8 7" />
}

function EquipmentPictogram({ kind, accent }: { kind: string; accent: string }) {
  const common = { fill: 'none', stroke: accent, strokeWidth: 5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (kind) {
    case 'camera': return <><path d="M24 37H38L44 29H59L65 37H76V69H24Z" {...common} /><circle cx="50" cy="53" r="11" {...common} /><path d="M69 43H70" {...common} /></>
    case 'recorder': return <><rect x="30" y="20" width="40" height="61" rx="9" {...common} /><circle cx="50" cy="39" r="10" {...common} /><circle cx="50" cy="39" r="3" fill={accent} /><path d="M39 59H61M39 68H55" {...common} /></>
    case 'radio': return <><path d="M35 24L43 10M31 27H70V80H31Z" {...common} /><path d="M40 44H61M40 53H61" {...common} /><circle cx="50" cy="67" r="7" {...common} /><circle cx="63" cy="34" r="3" fill={accent} /></>
    case 'tablet': return <><rect x="27" y="15" width="46" height="70" rx="8" {...common} /><path d="M35 27H65V67H35Z" {...common} /><circle cx="50" cy="76" r="2.5" fill={accent} /></>
    case 'file': return <><path d="M28 17H60L72 29V82H28Z" {...common} /><path d="M59 18V31H71M38 45H62M38 56H62M38 67H56" {...common} /></>
    case 'flashlight': return <><path d="M32 65L50 47L61 58L43 76Z" {...common} /><path d="M45 42L56 31L77 52L66 63Z" {...common} /><path d="M58 30L68 20M70 38L83 34M49 23L53 10" {...common} /></>
    case 'key': return <><circle cx="38" cy="42" r="15" {...common} /><path d="M49 53L76 80M63 67L71 59M70 74L78 66" {...common} /></>
    case 'toolbox': return <><path d="M21 38H79V78H21Z" {...common} /><path d="M37 38V29Q37 23 43 23H57Q63 23 63 29V38M21 53H79M45 53V62H55V53" {...common} /></>
    case 'first-aid': return <><rect x="18" y="27" width="64" height="52" rx="9" {...common} /><path d="M38 27V20H62V27M44 38H56V50H68V62H56V74H44V62H32V50H44Z" fill={accent} /></>
    case 'firearm': return <><path d="M17 43H66L83 53L64 59H52L45 78H31L35 58H17Z" {...common} /><path d="M57 43L65 35H77" {...common} /></>
    case 'cover': return <><path d="M17 70V31H83V70" {...common} /><path d="M27 70V48H73V70M17 39H83" {...common} /></>
    case 'hide-zone': return <><path d="M17 73Q21 30 50 19Q79 30 83 73Z" {...common} /><path d="M31 71Q35 48 50 40Q65 48 69 71" {...common} /><Eye cy={62} scale={0.34} color={accent} /></>
    default: return <circle cx="50" cy="50" r="12" fill={accent} />
  }
}

function glyph(kind: string, label: string, accent: string): ReactNode {
  if (kind === 'agent-token') return <AgentToken label={label} />
  if (kind === 'anomaly-token') return <AnomalyToken label={label} />
  if (kind === 'agency-marker') return <>
    <circle cx="50" cy="50" r="45" fill="#fff8f5" stroke={red} strokeWidth="4" />
    <path d="M50 13L87 78H13Z" fill="#f7e7e7" stroke={red} strokeWidth="6" strokeLinejoin="round" />
    <circle cx="50" cy="53" r="10" fill={red} /><path d="M27 78H73" stroke={red} strokeWidth="5" strokeLinecap="round" />
  </>

  if (kind.startsWith('wall-')) {
    const glass = kind === 'wall-glass'
    const partition = kind === 'wall-partition'
    return <>
      <rect x="1.5" y="27" width="97" height="46" rx="4" fill={glass ? '#cfe9ef' : partition ? '#cbd0d2' : ink} stroke={ink} strokeWidth="3" />
      {glass && <><path d="M9 65L31 35M35 66L58 34M63 66L86 34" stroke="#fff" strokeWidth="4" opacity=".82" /><path d="M3 50H97" stroke={blue} strokeWidth="2" opacity=".6" /></>}
      {partition && <path d="M7 50H93" stroke="#fff" strokeWidth="2.5" strokeDasharray="9 5" />}
      {!glass && !partition && <path d="M8 36H92M8 50H92M8 64H92" stroke="#526067" strokeWidth="2" opacity=".55" />}
    </>
  }
  if (kind === 'door-standard') return <><path d="M18 87V15H83" fill="none" stroke={ink} strokeWidth="5" /><path d="M18 15A69 69 0 0 1 83 80" fill="none" stroke={muted} strokeWidth="2.5" strokeDasharray="5 4" /><path d="M18 15L76 73" stroke={accent} strokeWidth="5" /><circle cx="68" cy="65" r="3" fill={paper} /></>
  if (kind === 'door-sliding') return <><rect x="3" y="32" width="94" height="36" rx="4" fill={paper} stroke={ink} strokeWidth="3" /><path d="M50 34V66M16 50H42M58 50H84" stroke={accent} strokeWidth="4" /><path d="M33 43L42 50L33 57M67 43L58 50L67 57" fill="none" stroke={accent} strokeWidth="2.5" /></>
  if (kind === 'door-security') return <><rect x="8" y="20" width="84" height="60" rx="4" fill="#67757b" stroke={ink} strokeWidth="4" /><path d="M16 28L84 72M84 28L16 72" stroke="#aeb8bb" strokeWidth="3" /><circle cx="78" cy="50" r="5" fill={gold} stroke={ink} strokeWidth="2" /></>
  if (kind.startsWith('window-')) return <><rect x="3" y="27" width="94" height="46" rx="4" fill="#d8edf1" stroke={ink} strokeWidth="3" /><path d="M10 64L34 35M38 66L63 34M67 66L91 36" stroke="#fff" strokeWidth="4" /><path d="M50 29V71" stroke={blue} strokeWidth="2.5" /></>
  if (kind === 'elevator') return <><rect x="13" y="8" width="74" height="84" rx="8" fill="#dce1e2" stroke={ink} strokeWidth="3" /><path d="M50 13V87" stroke={ink} strokeWidth="3" /><path d="M33 30L42 20H24ZM67 70L58 80H76Z" fill={accent} /><Label value="电梯" /></>
  if (kind === 'stairs') return <><rect x="4" y="7" width="92" height="86" rx="5" fill="#f0eee8" stroke={ink} strokeWidth="2" /><path d="M9 84H25V71H41V58H57V45H73V32H91" fill="none" stroke={ink} strokeWidth="6" /><path d="M18 76L82 20M70 20H82V32" fill="none" stroke={accent} strokeWidth="3" /></>
  if (kind === 'corridor') return <><rect x="2" y="17" width="96" height="66" rx="7" fill="#e9e7e0" stroke={ink} strokeWidth="3" strokeDasharray="8 4" /><path d="M9 50H91" stroke={accent} strokeWidth="2.5" strokeDasharray="9 6" /><Label value={label} y={54} /></>
  if (['cubicle', 'workstation', 'desk'].includes(kind)) return <><rect x="8" y="14" width="84" height="64" rx="6" fill="#dac7ab" stroke={ink} strokeWidth="3" /><path d="M16 25H84M50 25V70" stroke="#8c6e50" strokeWidth="3" />{kind !== 'desk' && <><circle cx="50" cy="87" r="8" fill={accent} stroke={ink} strokeWidth="2" /><path d="M50 78V69" stroke={ink} strokeWidth="3" /></>}<Label value={label} y={58} /></>
  if (['restroom', 'archive-room', 'server-room'].includes(kind)) {
    const symbol = kind === 'restroom'
      ? <><circle cx="35" cy="31" r="7" fill={accent} /><path d="M35 41V67M24 51H46" stroke={accent} strokeWidth="6" /><circle cx="67" cy="31" r="7" fill={ink} /><path d="M67 41V67M56 51H78" stroke={ink} strokeWidth="6" /></>
      : kind === 'archive-room'
        ? <><rect x="17" y="17" width="66" height="57" rx="3" fill="#c89b60" stroke={ink} strokeWidth="3" /><path d="M17 35H83M17 54H83M43 35V54" stroke={ink} strokeWidth="2" /><path d="M31 42H36M63 61H68" stroke={paper} strokeWidth="3" /></>
        : <><rect x="23" y="10" width="54" height="70" rx="4" fill="#34464d" stroke={ink} strokeWidth="3" /><path d="M31 23H69M31 37H69M31 51H69M31 65H69" stroke="#79c7bc" strokeWidth="3" /><circle cx="65" cy="23" r="2.5" fill={gold} /></>
    return <>{symbol}<Label value={label} /></>
  }

  if (kind === 'road-straight' || kind === 'arterial-road') return <><rect x="1" y="15" width="98" height="70" rx="2" fill={road} /><path d="M2 19H98M2 81H98" stroke="#edf0ef" strokeWidth="3" /><RoadMarkings />{kind === 'arterial-road' && <><path d="M3 34H97M3 66H97" stroke="#fff" strokeWidth="1.5" strokeDasharray="8 6" /></>}</>
  if (kind === 'road-cross') return <><path d="M0 33H33V0H67V33H100V67H67V100H33V67H0Z" fill={road} /><RoadMarkings /><RoadMarkings vertical /></>
  if (kind === 'road-t') return <><path d="M0 20H100V61H70V100H30V61H0Z" fill={road} /><path d="M3 41H97M50 45V97" stroke={gold} strokeWidth="2.2" strokeDasharray="8 7" /></>
  if (kind === 'road-curve') return <><path d="M5 100C5 47 47 5 100 5V45C69 45 45 69 45 100Z" fill={road} /><path d="M25 100C25 58 58 25 100 25" fill="none" stroke={gold} strokeWidth="2.5" strokeDasharray="8 7" /></>
  if (kind === 'sidewalk') return <><rect x="2" y="20" width="96" height="60" fill={concrete} stroke={ink} strokeWidth="3" /><path d="M14 21V79M32 21V79M50 21V79M68 21V79M86 21V79" stroke="#a7afaf" strokeWidth="2" /></>
  if (kind === 'green-belt' || kind === 'garden') return <><rect x="3" y="10" width="94" height="80" rx="13" fill="#bfd6bb" stroke={green} strokeWidth="3" />{[22, 50, 78].map((x) => <g key={x}><circle cx={x} cy="43" r="13" fill={green} /><circle cx={x - 7} cy="47" r="8" fill="#619572" /><path d={`M${x} 54V73`} stroke="#715b42" strokeWidth="4" /></g>)}<Label value={label} /></>
  if (kind === 'plaza') return <><rect x="4" y="4" width="92" height="92" rx="6" fill="#ddd3c3" stroke={ink} strokeWidth="3" /><path d="M5 27H95M5 50H95M5 73H95M27 5V95M50 5V95M73 5V95" stroke="#b4a996" strokeWidth="1.3" /><circle cx="50" cy="50" r="20" fill="#ebe4d8" stroke="#b4a996" strokeWidth="2" /><Label value={label} y={54} /></>
  if (kind === 'building-outline') return <><path d="M10 87V22L50 7L90 22V87Z" fill="#d5dde0" stroke={ink} strokeWidth="4" /><path d="M23 30H40V46H23ZM60 30H77V46H60ZM23 55H40V71H23ZM60 55H77V71H60Z" fill="#7694a1" /><path d="M44 87V69H56V87" fill="#657982" /><Label value={label} /></>
  if (kind === 'parking') return <><rect x="3" y="3" width="94" height="94" rx="5" fill="#5a666c" /><path d="M11 11V89M37 11V89M63 11V89M89 11V89" stroke="#fff" strokeWidth="2" /><rect x="34" y="29" width="32" height="43" rx="5" fill="#425056" stroke="#fff" strokeWidth="3" /><text x="50" y="62" textAnchor="middle" fill="#fff" fontSize="31" fontWeight="900">P</text></>
  if (kind === 'streetlight') return <><path d="M30 87H70M50 87V28Q50 13 65 13H78" fill="none" stroke={ink} strokeWidth="6" /><path d="M68 13H91L83 32H72Z" fill={gold} stroke={ink} strokeWidth="3" /><path d="M75 34L68 48M84 34L89 47" stroke={gold} strokeWidth="2" opacity=".7" /></>
  if (kind === 'traffic-light') return <><path d="M50 93V79M34 93H66" stroke={ink} strokeWidth="6" /><rect x="29" y="7" width="42" height="73" rx="11" fill={ink} /><circle cx="50" cy="24" r="8" fill="#df4249" /><circle cx="50" cy="44" r="8" fill={gold} /><circle cx="50" cy="64" r="8" fill="#4cb36e" /></>
  if (kind === 'road-sign') return <><path d="M50 92V51M35 92H65" stroke={ink} strokeWidth="6" /><path d="M12 13H87L96 32L87 51H12L3 32Z" fill="#496b80" stroke={ink} strokeWidth="3" /><Label value={label} y={36} fill="#fff" max={5} /></>

  if (kind === 'chaos-zone') return <><path d="M11 21Q27 1 47 15T83 18Q103 37 85 57T78 88Q48 103 27 86T8 55Q-3 35 11 21Z" fill={blueSoft} stroke={blue} strokeWidth="4" strokeDasharray="8 5" /><path d="M19 28L40 18M12 49L58 18M13 70L82 25M25 88L90 42M51 92L87 67" stroke={blue} strokeWidth="3" opacity=".28" /><Eye cy={50} scale={0.45} /><Label value={label} y={57} fill={blue} /></>
  if (kind === 'sound-zone' || kind === 'sight-anomaly') return <><ellipse cx="50" cy="50" rx="44" ry="40" fill={blueSoft} stroke={blue} strokeWidth="3" strokeDasharray="7 5" />{kind === 'sound-zone' ? <><path d="M23 55H36L51 69V31L36 45H23Z" fill={blue} /><path d="M61 40Q73 50 61 60M69 32Q90 50 69 68" fill="none" stroke={blue} strokeWidth="4" /></> : <Eye scale={0.8} />}</>
  if (['eerie-point', 'hidden-clue', 'secret-mechanism', 'hidden-camera'].includes(kind)) {
    const overlay = kind === 'hidden-clue' ? '?' : kind === 'secret-mechanism' ? '◇' : kind === 'hidden-camera' ? '●' : ''
    return <><circle cx="50" cy="50" r="44" fill="#f4faff" stroke={blue} strokeWidth="3" strokeDasharray="7 5" /><Eye cy={47} scale={0.7} />{overlay && <text x="50" y="55" textAnchor="middle" fill="#fff" fontSize={kind === 'hidden-camera' ? 18 : 22} fontWeight="900">{overlay}</text>}<Label value={label} y={94} fill={blue} /></>
  }
  if (kind === 'clue-unknown' || kind === 'danger' || kind === 'numbered-point') {
    const mark = kind === 'clue-unknown' ? '?' : kind === 'danger' ? '!' : label || '1'
    return <><path d="M50 5C28 5 12 22 12 43C12 70 50 96 50 96S88 70 88 43C88 22 72 5 50 5Z" fill={kind === 'danger' ? red : accent} stroke={ink} strokeWidth="3" /><circle cx="50" cy="43" r="22" fill="#fff" opacity=".12" /><text x="50" y="58" textAnchor="middle" fill="#fff" fontSize={mark.length > 2 ? 24 : 41} fontWeight="900">{mark}</text></>
  }

  return <><rect x="7" y="7" width="86" height="86" rx="21" fill="#fbfaf6" stroke={ink} strokeWidth="3" /><path d="M16 74Q50 90 84 74" fill="none" stroke={accent} strokeWidth="2" opacity=".22" /><EquipmentPictogram kind={kind} accent={accent} /><Label value={label} y={88} max={6} /></>
}

export function AgencyVisual({ shape }: { shape: AgencyShape }) {
  const hidden = Boolean(shape.meta.agencyHidden)
  const preserveAspectRatio = FIT_KINDS.has(shape.props.kind) ? 'xMidYMid meet' : 'none'
  const { w, h, kind, label, accent } = shape.props
  const fontSize = Math.max(8, Math.min(12, Math.min(w, h) * .12))
  const displayLabel = label.length > 14 ? `${label.slice(0, 14)}…` : label
  const labelWidth = Math.min(Math.max(40, displayLabel.length * fontSize + 16), Math.max(w, 64))
  const labelHeight = fontSize + 8
  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-label={label} style={{ overflow: 'visible' }}>
      <svg x="0" y="0" width={w} height={h} viewBox="0 0 100 100" preserveAspectRatio={preserveAspectRatio}>
        <EmbeddedLabelsContext.Provider value={false}>
          <g opacity={hidden ? 0.68 : 1}>{glyph(kind, label, accent)}</g>
        </EmbeddedLabelsContext.Provider>
      </svg>
      <g className="agency-shape-label" transform={`translate(0 ${h + 3})`}>
        <rect x={(w - labelWidth) / 2} y="0" width={labelWidth} height={labelHeight} fill="#f8f6f0" stroke="#353b3e" strokeWidth="1" />
        <rect x={(w - labelWidth) / 2 + 2} y="2" width="3" height={labelHeight - 4} fill={accent} />
        <text x={w / 2 + 2} y={fontSize + 3} textAnchor="middle" fill="#182125" fontSize={fontSize} fontWeight="800">{displayLabel}</text>
      </g>
    </svg>
  )
}

export function AgencyGlyphPreview({ kind, label, accent }: { kind: string; label: string; accent: string }) {
  return <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <EmbeddedLabelsContext.Provider value={false}>{glyph(kind, label, accent)}</EmbeddedLabelsContext.Provider>
  </svg>
}
