/**
 * What the transfers screen may say after an action.
 *
 * The screen used to announce success the moment the call came back without an error, so a click that changed nothing
 * read as a completed approval: the status stayed «مسودة», no message explained it, and the person pressed it again.
 * The row itself is the only evidence worth reporting on, so every action re-reads it and says what it found.
 */
export type TransferAction = 'approve' | 'dispatch' | 'receive' | 'refuse' | 'delete';

/** The status each action has to leave behind. A delete leaves no row at all. */
const RESULTING: Record<Exclude<TransferAction, 'delete'>, string[]> = {
  approve: ['approved'],
  dispatch: ['in_transit'],
  receive: ['partially_received', 'completed'],
  refuse: ['cancelled'],
};

const ARABIC: Record<TransferAction, string> = {
  approve: 'اعتماد التحويل', dispatch: 'إرسال التحويل', receive: 'استلام التحويل', refuse: 'إلغاء التحويل', delete: 'حذف المسودة',
};

const STATUS: Record<string, string> = {
  draft: 'مسودة', approved: 'معتمد', preparing: 'قيد التحضير', in_transit: 'في الطريق',
  partially_received: 'مستلم جزئيًا', completed: 'مكتمل', cancelled: 'ملغي',
};

export type TransferOutcome = { ok: boolean; message: string };

/**
 * @param after the row as it now reads, or null when it is gone.
 */
export function transferOutcome(action: TransferAction, after: { status?: string | null } | null): TransferOutcome {
  const done = `${ARABIC[action]} تم.`;
  if (action === 'delete') return after ? { ok: false, message: `${ARABIC.delete} ما اتنفذش — التحويل لسه موجود.` } : { ok: true, message: `${ARABIC.delete} تم.` };
  if (!after) return { ok: false, message: `${ARABIC[action]} ما اتنفذش — التحويل مش موجود. حدّث الصفحة.` };
  const status = String(after.status || '');
  if (RESULTING[action].includes(status)) return { ok: true, message: done };
  return { ok: false, message: `${ARABIC[action]} ما اتنفذش — الحالة لسه «${STATUS[status] || status || 'غير معروفة'}». حدّث الصفحة وجرب تاني.` };
}

/**
 * The code 0282 answers when an action waited too long on another one.
 *
 * Production answered HTTP 500 once out of 89 approvals: the call queued behind the transfer row lock, and the
 * authenticated role's statement_timeout cancelled it (57014), which PostgREST does not map to anything the console
 * can read. The database now names that case, and the screen does two things with it: it retries once, because a lock
 * held a moment ago is usually free now, and if it is still held it says so in words instead of showing the code.
 */
export const TRANSFER_BUSY = 'TRANSFER_BUSY';

export function isTransferBusy(error: unknown): boolean {
  const raw = error as any;
  const text = typeof raw === 'string' ? raw : String(raw?.message || raw?.details || raw?.hint || '');
  return text.includes(TRANSFER_BUSY);
}

export function transferBusyMessage(action: TransferAction): string {
  return `${ARABIC[action]} ما اتنفذش — التحويل مشغول بحركة تانية. جرّب تاني بعد لحظة.`;
}

/**
 * One call, and one more if the first was refused because the transfer was busy. The wait is passed in so a test does
 * not spend it.
 */
export async function callTransferWithRetry<T>(
  call: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  const first = await call();
  if (!isTransferBusy((first as any)?.error)) return first;
  await wait(700);
  return call();
}
