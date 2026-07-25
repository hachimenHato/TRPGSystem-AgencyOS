import type { AgencyCatalogCategory, AgencyLayer } from './types.js'

export type AgencyCategoryId = AgencyCatalogCategory

export interface AgencyCatalogItem {
  kind: string
  label: string
  shortLabel: string
  category: AgencyCategoryId
  defaultSize: { w: number; h: number }
  layer: AgencyLayer
  gmOnly?: boolean
  description: string
}

export interface AgencyCategory {
  id: AgencyCategoryId
  label: string
  hint: string
}

export const AGENCY_CATEGORIES: AgencyCategory[] = [
  { id: 'tokens', label: '行动单位', hint: '特工与异常体' },
  { id: 'indoor', label: '室内平面', hint: '办公、民居与机构设施' },
  { id: 'outdoor', label: '城市街区', hint: '道路、建筑与公共空间' },
  { id: 'equipment', label: '外勤标记', hint: '设备、道具、战斗与线索' },
  { id: 'anomaly', label: '异常管控', hint: '机构专属 GM 标记' },
]

const indoor = (kind: string, label: string, shortLabel: string, w: number, h: number, description: string): AgencyCatalogItem => ({
  kind, label, shortLabel, category: 'indoor', defaultSize: { w, h }, layer: 'base', gmOnly: true, description,
})
const outdoor = (kind: string, label: string, shortLabel: string, w: number, h: number, description: string): AgencyCatalogItem => ({
  kind, label, shortLabel, category: 'outdoor', defaultSize: { w, h }, layer: 'base', gmOnly: true, description,
})
const equipment = (kind: string, label: string, shortLabel: string, description: string): AgencyCatalogItem => ({
  kind, label, shortLabel, category: 'equipment', defaultSize: { w: 96, h: 96 }, layer: 'player', description,
})
const anomaly = (kind: string, label: string, shortLabel: string, w = 96, h = 96): AgencyCatalogItem => ({
  kind, label, shortLabel, category: 'anomaly', defaultSize: { w, h }, layer: 'gm', gmOnly: true, description: `${label}，仅主持人可创建和操作。`,
})

export const AGENCY_CATALOG: AgencyCatalogItem[] = [
  { kind: 'agent-token', label: '特工 Token', shortLabel: '特工', category: 'tokens', defaultSize: { w: 96, h: 96 }, layer: 'player', description: '红色机构特工标识，自动显示当前特工姓名，仅本人可移动。' },
  { kind: 'anomaly-token', label: '异常体 Token', shortLabel: '异常体', category: 'tokens', defaultSize: { w: 96, h: 96 }, layer: 'gm', gmOnly: true, description: '蓝色眼睛异常体标识，仅主持人可操作。' },

  indoor('wall-solid', '实心墙体', '实墙', 320, 32, '用于建筑承重墙和外墙。'),
  indoor('wall-partition', '隔断墙', '隔墙', 256, 32, '用于办公室和室内轻质隔断。'),
  indoor('wall-glass', '玻璃墙', '玻璃', 256, 32, '半透明玻璃隔断。'),
  indoor('door-standard', '标准房门', '房门', 96, 96, '带开启方向弧线的标准门。'),
  indoor('door-sliding', '推拉门', '推拉', 128, 32, '双扇推拉门。'),
  indoor('door-security', '铁门 / 安全门', '铁门', 96, 32, '机房、档案室等安全门。'),
  indoor('window-standard', '标准窗户', '窗户', 128, 32, '墙面标准窗。'),
  indoor('window-floor', '落地窗', '落地窗', 160, 32, '大面积落地玻璃窗。'),
  indoor('elevator', '电梯', '电梯', 112, 112, '电梯轿厢与门位。'),
  indoor('stairs', '楼梯间', '楼梯', 160, 112, '直跑楼梯预制块。'),
  indoor('corridor', '走廊通道', '走廊', 256, 96, '室内通行区域。'),
  indoor('cubicle', '办公室隔间', '隔间', 128, 112, '标准办公隔间。'),
  indoor('workstation', '工位', '工位', 112, 80, '带座位的办公工位。'),
  indoor('desk', '办公桌', '办公桌', 128, 80, '通用办公桌。'),
  indoor('restroom', '卫生间', '卫生间', 144, 112, '卫生间简易预制块。'),
  indoor('archive-room', '档案室', '档案室', 160, 128, '档案柜与资料区域。'),
  indoor('server-room', '机房', '机房', 160, 128, '服务器机柜预制块。'),

  outdoor('road-straight', '直行马路', '直路', 320, 160, '双向城市道路。'),
  outdoor('road-cross', '十字路口', '十字', 240, 240, '四向十字路口。'),
  outdoor('road-t', '丁字路口', '丁字', 240, 240, '三向丁字路口。'),
  outdoor('road-curve', '弯道', '弯道', 240, 240, '九十度城市弯道。'),
  outdoor('sidewalk', '人行道 / 路沿', '人行道', 320, 80, '道路两侧步行区域。'),
  outdoor('green-belt', '绿化带', '绿化带', 320, 80, '城市道路绿化分隔带。'),
  outdoor('arterial-road', '城市主干道', '主干道', 400, 160, '多车道城市主干路。'),
  outdoor('plaza', '广场 / 露天区域', '广场', 240, 240, '公共广场与露天区域。'),
  outdoor('building-outline', '楼房外部轮廓', '建筑', 240, 240, '建筑、商铺、写字楼外框。'),
  outdoor('garden', '花园 / 草坪', '花园', 240, 160, '树木和草坪绿化区域。'),
  outdoor('parking', '停车场', '停车场', 320, 240, '带车位标线的停车区域。'),
  outdoor('streetlight', '路灯', '路灯', 80, 80, '城市路灯点位。'),
  outdoor('traffic-light', '交通灯', '交通灯', 80, 80, '红黄绿交通信号灯。'),
  outdoor('road-sign', '路牌', '路牌', 80, 80, '道路与位置指示牌。'),

  equipment('camera', '监控摄像头', '监控', '标记摄像头朝向与监控覆盖。'),
  equipment('recorder', '录音设备', '录音', '录音器或窃听设备点位。'),
  equipment('radio', '对讲机', '对讲机', '外勤通信设备。'),
  equipment('tablet', '调查平板', '平板', '调查终端与数据设备。'),
  equipment('file', '文件档案', '档案', '文档、卷宗与纸质线索。'),
  equipment('flashlight', '手电', '手电', '照明工具与光源点。'),
  equipment('key', '钥匙', '钥匙', '门禁与钥匙线索。'),
  equipment('toolbox', '工具箱', '工具箱', '维修、破拆与工程工具。'),
  equipment('first-aid', '急救包', '急救', '急救物资与医疗点。'),
  equipment('firearm', '枪械点位', '枪械', '武器出现或存放点。'),
  equipment('cover', '掩体 / 遮挡物', '掩体', '战术掩体和视线遮挡。'),
  equipment('hide-zone', '可躲藏区域', '藏身', '可藏身或伏击的区域。'),
  equipment('clue-unknown', '未知线索', '？', '尚未确认的调查点。'),
  equipment('danger', '危险点', '！', '已知危险或高风险区域。'),
  equipment('numbered-point', '数字编号点', '编号', '按顺序整理调查点位。'),

  anomaly('agency-marker', '机构三角标识', '机构'),
  anomaly('chaos-zone', '混沌扩散区域', '混沌区', 240, 160),
  anomaly('eerie-point', '诡异点位', '诡异'),
  anomaly('sound-zone', '异响区域', '异响', 160, 160),
  anomaly('sight-anomaly', '视线异常区域', '视线', 160, 160),
  anomaly('hidden-clue', '隐藏线索', '隐藏'),
  anomaly('secret-mechanism', '隐蔽机关', '机关'),
  anomaly('hidden-camera', '偷拍设备', '偷拍'),
]

export const CATALOG_BY_KIND = new Map(AGENCY_CATALOG.map((item) => [item.kind, item]))

export function getCatalogItem(kind: string): AgencyCatalogItem {
  return CATALOG_BY_KIND.get(kind) ?? AGENCY_CATALOG[0]
}
