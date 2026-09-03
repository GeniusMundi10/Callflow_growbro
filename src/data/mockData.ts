import type { CallLog, PhoneNumber, RoutingRule, User } from "../types";

export const AVATAR_COLORS = [
  "#4E6BFF",
  "#3DDC97",
  "#F5A524",
  "#F45B69",
  "#9C6BFF",
  "#2FB8C6",
];

export const SAMPLE_RECORDINGS = [
  "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3",
  "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3",
  "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3",
  "https://www.soundhelix.com/examples/mp3/SoundHelix-Song-4.mp3",
];

export function randomRecording() {
  return SAMPLE_RECORDINGS[
    Math.floor(Math.random() * SAMPLE_RECORDINGS.length)
  ];
}

export function randomExternalNumber() {
  const codes = ["98", "97", "99", "70", "88", "63"];
  const code = codes[Math.floor(Math.random() * codes.length)];
  const rest = Math.floor(10000000 + Math.random() * 89999999);
  return `+91 ${code}${rest.toString().slice(0, 3)} ${rest
    .toString()
    .slice(3, 8)}`;
}

export const seedUsers: User[] = [
  {
    id: "u-admin",
    name: "Priya Nair",
    email: "priya@mukku.ai",
    role: "admin",
    status: "active",
    presence: "available",
    avatarColor: AVATAR_COLORS[0],
  },
  {
    id: "u-1",
    name: "Arjun Mehta",
    email: "arjun@mukku.ai",
    role: "sales_agent",
    status: "active",
    presence: "available",
    avatarColor: AVATAR_COLORS[1],
  },
  {
    id: "u-2",
    name: "Sara Khan",
    email: "sara@mukku.ai",
    role: "sales_agent",
    status: "active",
    presence: "available",
    avatarColor: AVATAR_COLORS[2],
  },
  {
    id: "u-3",
    name: "Dev Patel",
    email: "dev@mukku.ai",
    role: "sales_agent",
    status: "active",
    presence: "offline",
    avatarColor: AVATAR_COLORS[3],
  },
  {
    id: "u-4",
    name: "Meera Iyer",
    email: "meera@mukku.ai",
    role: "sales_agent",
    status: "inactive",
    presence: "offline",
    avatarColor: AVATAR_COLORS[4],
  },
];

export const seedNumbers: PhoneNumber[] = [
  {
    id: "n-web-1",
    number: "+91 80 4718 2201",
    label: "Website — Home page CTA",
    type: "website",
  },
  {
    id: "n-web-2",
    number: "+91 80 4718 2202",
    label: "Website — Pricing page",
    type: "website",
  },
  {
    id: "n-web-3",
    number: "+91 80 4718 2203",
    label: "Google Ads — Search campaign",
    type: "website",
  },
  {
    id: "n-agent-1",
    number: "+91 98450 11201",
    label: "Arjun's direct line",
    type: "agent",
    assignedAgentId: "u-1",
  },
  {
    id: "n-agent-2",
    number: "+91 98450 11202",
    label: "Sara's direct line",
    type: "agent",
    assignedAgentId: "u-2",
  },
  {
    id: "n-agent-3",
    number: "+91 98450 11203",
    label: "Dev's direct line",
    type: "agent",
    assignedAgentId: "u-3",
  },
];

export const seedRoutingRules: RoutingRule[] = [
  {
    id: "r-1",
    websiteNumberId: "n-web-1",
    agentIds: ["u-1", "u-2"],
    mode: "round_robin",
    lastAssignedIndex: -1,
  },
  {
    id: "r-2",
    websiteNumberId: "n-web-2",
    agentIds: ["u-2"],
    mode: "single",
    lastAssignedIndex: -1,
  },
  {
    id: "r-3",
    websiteNumberId: "n-web-3",
    agentIds: ["u-1", "u-2", "u-3"],
    mode: "round_robin",
    lastAssignedIndex: -1,
  },
];

function minutesAgo(m: number) {
  return new Date(Date.now() - m * 60_000).toISOString();
}

export const seedCallLogs: CallLog[] = [
  {
    id: "c-1",
    agentId: "u-1",
    agentName: "Arjun Mehta",
    callerNumber: "+91 98801 22334",
    websiteNumberId: "n-web-1",
    direction: "inbound",
    timestamp: minutesAgo(12),
    duration: 184,
    status: "completed",
    recordingUrl: randomRecording(),
  },
  {
    id: "c-2",
    agentId: "u-2",
    agentName: "Sara Khan",
    callerNumber: "+91 99120 88771",
    websiteNumberId: "n-web-2",
    direction: "inbound",
    timestamp: minutesAgo(38),
    duration: 0,
    status: "missed",
  },
  {
    id: "c-3",
    agentId: "u-1",
    agentName: "Arjun Mehta",
    callerNumber: "+91 70123 44556",
    direction: "outbound",
    timestamp: minutesAgo(65),
    duration: 302,
    status: "completed",
    recordingUrl: randomRecording(),
  },
  {
    id: "c-4",
    agentId: "u-3",
    agentName: "Dev Patel",
    callerNumber: "+91 88991 22110",
    websiteNumberId: "n-web-3",
    direction: "inbound",
    timestamp: minutesAgo(140),
    duration: 96,
    status: "completed",
    recordingUrl: randomRecording(),
  },
  {
    id: "c-5",
    agentId: "u-2",
    agentName: "Sara Khan",
    callerNumber: "+91 63005 90012",
    websiteNumberId: "n-web-1",
    direction: "inbound",
    timestamp: minutesAgo(210),
    duration: 0,
    status: "missed",
  },
];

export function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}
