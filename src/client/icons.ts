import {
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  File,
  FileText,
  FolderInput,
  FolderOutput,
  History,
  Home,
  Image,
  Maximize2,
  Play,
  Plus,
  QrCode,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Video,
  Wifi,
  X,
  AlertTriangle,
  type IconNode,
} from 'lucide';

const ICONS = {
  home: Home,
  history: History,
  book: BookOpen,
  settings: Settings,
  wifi: Wifi,
  qrCode: QrCode,
  maximize: Maximize2,
  copy: Copy,
  check: Check,
  checkCircle: CheckCircle2,
  play: Play,
  stop: Square,
  send: Send,
  folderIn: FolderInput,
  folderOut: FolderOutput,
  image: Image,
  video: Video,
  fileText: FileText,
  file: File,
  arrowDownLeft: ArrowDownLeft,
  arrowUpRight: ArrowUpRight,
  search: Search,
  shield: ShieldCheck,
  plus: Plus,
  sparkles: Sparkles,
  trash: Trash2,
  x: X,
  alert: AlertTriangle,
} satisfies Record<string, IconNode>;

export type IconName = keyof typeof ICONS;

function escapeAttr(val: string | number): string {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function iconSvg(name: IconName, size = 18, className = ''): string {
  const nodes = ICONS[name];
  const children = nodes
    .map(([tag, attrs]) => {
      const attrStr = Object.entries(attrs)
        .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
        .map(([k, v]) => `${k}="${escapeAttr(v)}"`)
        .join(' ');
      return `<${tag} ${attrStr}></${tag}>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${escapeAttr(className)}" aria-hidden="true">${children}</svg>`;
}
