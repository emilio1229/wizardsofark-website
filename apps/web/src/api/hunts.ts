import { useEffect, useState } from 'react';
import { requestJson as huntRequest } from './request';
export { requestJson as huntRequest, ApiRequestError as HuntRequestError } from './request';

export const huntStatuses = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'CLOSED', 'ARCHIVED'] as const;
export const claimStatuses = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'REWARDED'] as const;
export const witnessLabels = ['First Witness', 'Second Witness', 'Third Witness', 'The Lost Familiar'];
export const huntSlug = 'lost-familiar';

export type Hunt = {
  slug: string;
  title: string;
  chapter: string;
  description: string;
  riddle: string;
  rules: string[];
  reward: string;
  startsAt: string | null;
  endsAt: string | null;
  status: typeof huntStatuses[number];
  maximumWinners: number;
  completed: boolean;
  verificationMode: 'ALL' | 'INDIVIDUAL';
  maximumClaimsPerPlayer: number;
  codeCount: number;
  legacy: boolean;
  totalRewards: number;
  claimed: number;
};

export type AdminHunt = Omit<Hunt, 'completed' | 'totalRewards'> & {
  slots: { id: string; configured: boolean; claimed: boolean }[];
  closeOnCodes: boolean;
  closeOnWinners: boolean;
  id: string; configured: boolean; updatedAt: string; deletedAt: string | null };
export type Claim = { code: string; verifiedAt: string; ticketUrl: string };
export type AdminClaim = Omit<Claim, 'ticketUrl'> & {
  id: string;
  eventId: string;
  slotId: string | null;
  accountId: string;
  accountUsername: string | null;
  discordUsername: string | null;
  awaitingDiscordUsername: boolean;
  status: typeof claimStatuses[number];
  ticketReference: string | null;
  ticketSubmittedAt: string | null;
  characterName: string | null;
  tribeName: string | null;
  adminNotes: string | null;
  reviewerId: string | null;
  reviewedAt: string | null;
  rewardedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function useHunts(path: string | null, refreshMs?: number) {
  const [result, setResult] = useState<{ path: string; data?: Hunt[]; error?: boolean }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const load = () => huntRequest<Hunt[]>(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ path, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ path, error: true }); });
    void load();
    const timer = refreshMs ? window.setInterval(load, refreshMs) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [path, refreshMs]);
  return result?.path === path ? result : undefined;
}
