// Every git sheet, in a chunk that comes with the first one opened.
import { late } from '../late';
import { PublishSheet } from './PublishSheet';
import { PullOverlapSheet, PullRebaseSheet } from './PullSheets';
import { ForcePushSheet, PushRejectedSheet } from './PushRejectedSheet';
import { SyncAllSheet } from './SyncAllSheet';
import { SwitchSheet } from './SwitchSheet';
import { NewBranchSheet } from './NewBranchSheet';
import { DeleteBranchSheet } from './DeleteBranchSheet';
import { WorktreeSheet } from './WorktreeSheet';
import { StashSheet } from './StashSheet';
import { DiscardSheet } from './DiscardSheet';
import type { GitSheet } from './slice';

const LandSheet = late(() => import('./LandSheet').then((m) => m.default));

export function Sheet({ sheet }: { sheet: GitSheet }) {
  switch (sheet.kind) {
    case 'publish': return <PublishSheet key={sheet.root} root={sheet.root} />;
    case 'rejected': return <PushRejectedSheet key={sheet.root} root={sheet.root} />;
    case 'forcePush': return <ForcePushSheet key={sheet.root} root={sheet.root} commits={sheet.commits} total={sheet.total} remoteOid={sheet.remoteOid} />;
    case 'pullRebase': return <PullRebaseSheet key={sheet.root} root={sheet.root} sync={sheet.sync} byResult={!!sheet.byResult} />;
    case 'pullOverlap': return <PullOverlapSheet key={sheet.root} root={sheet.root} files={sheet.files} rebase={sheet.rebase} sync={sheet.sync} />;
    case 'syncAll': return <SyncAllSheet rows={sheet.rows} run={sheet.run ?? 'sync'} />;
    case 'switch': return <SwitchSheet key={`${sheet.root}\n${sheet.ref}\n${sheet.clash?.join('\n') ?? ''}`} root={sheet.root} refName={sheet.ref} {...(sheet.clash ? { clash: sheet.clash } : {})} />;
    case 'newBranch': return <NewBranchSheet key={`${sheet.root}\n${sheet.from ?? ''}`} root={sheet.root} {...(sheet.from ? { from: sheet.from } : {})} />;
    case 'deleteBranch': return <DeleteBranchSheet key={`${sheet.root}\n${sheet.ref}`} root={sheet.root} refName={sheet.ref} {...(sheet.message ? { message: sheet.message } : {})} />;
    case 'worktree': return <WorktreeSheet key={`${sheet.root}\n${sheet.ref ?? ''}`} root={sheet.root} {...(sheet.ref ? { refName: sheet.ref } : {})} />;
    case 'land': return <LandSheet key={sheet.root} root={sheet.root} />;
    case 'stash': return <StashSheet key={sheet.root} root={sheet.root} />;
    case 'discard': return <DiscardSheet targets={sheet.targets} />;
    default: return null;
  }
}
