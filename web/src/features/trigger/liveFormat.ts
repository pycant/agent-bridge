export const LIVE_KIND_LABELS: Record<string, string> = {
  status: '状态',
  thinking: '思考',
  text: '发言',
  tool: '执行',
  tool_result: '返回',
  result: '结果',
  error: '错误',
};

export function formatLiveTime(ms: number): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });
}
