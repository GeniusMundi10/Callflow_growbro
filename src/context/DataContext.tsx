import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CallLog,
  PhoneNumber,
  Presence,
  RoutingRule,
  User,
} from "../types";
import {
  AVATAR_COLORS,
  randomRecording,
  seedCallLogs,
  seedNumbers,
  seedRoutingRules,
  seedUsers,
  uid,
} from "../data/mockData";
import { fetchAgents } from "../lib/telephony";
import { useToast } from "./ToastContext";

interface DataContextValue {
  users: User[];
  numbers: PhoneNumber[];
  routingRules: RoutingRule[];
  callLogs: CallLog[];
  agents: User[];

  addAgent: (name: string, email: string) => void;
  removeAgent: (id: string) => void;
  setAgentStatus: (id: string, status: "active" | "inactive") => void;
  setAgentPresence: (id: string, presence: Presence) => void;

  addNumber: (
    number: string,
    label: string,
    type: "website" | "agent",
    assignedAgentId?: string
  ) => void;
  removeNumber: (id: string) => void;
  assignAgentNumber: (numberId: string, agentId: string | undefined) => void;

  upsertRoutingRule: (
    websiteNumberId: string,
    agentIds: string[],
    mode: "single" | "round_robin"
  ) => void;

  simulateInboundCall: (websiteNumberId: string, callerNumber: string) => string;
  placeOutboundCall: (agentId: string, calleeNumber: string) => string;
  updateCallLog: (id: string, patch: Partial<CallLog>) => void;
}

const DataContext = createContext<DataContextValue | null>(null);

const DATA_STORAGE_KEY = "calldesk.data.v1";

interface StoredData {
  users: User[];
  numbers: PhoneNumber[];
  routingRules: RoutingRule[];
  callLogs: CallLog[];
}

function loadStoredData(): StoredData | null {
  try {
    const stored = localStorage.getItem(DATA_STORAGE_KEY);
    if (!stored) return null;

    const parsed = JSON.parse(stored) as StoredData;
    if (
      !Array.isArray(parsed.users) ||
      !Array.isArray(parsed.numbers) ||
      !Array.isArray(parsed.routingRules) ||
      !Array.isArray(parsed.callLogs)
    ) {
      return null;
    }
    const liveAgentNames = new Set(["Sandeep", "Sujal", "Bhavya", "Kunal", "Jatin", "Chanchal"]);
    const hasLiveRoster = parsed.users.some((user) => user.role === "sales_agent" && liveAgentNames.has(user.name));
    if (!hasLiveRoster) {
      parsed.users = seedUsers;
    }
    return parsed;
  } catch {
    return null;
  }
}

function accountNameKey(name: string) {
  return name.trim().toLocaleLowerCase();
}

function mergeLiveSalesAccounts(currentUsers: User[], liveAgents: Awaited<ReturnType<typeof fetchAgents>>) {
  const admin = currentUsers.find((user) => user.role === "admin") ?? seedUsers.find((user) => user.role === "admin");
  const priorityNames = ["Abhishek Verma", "Saiansh Arora", "Himanshu Dubey", "Deepak Prasad"];
  const orderedAgents = [...liveAgents].sort((left, right) => {
    const leftPriority = priorityNames.indexOf(left.full_name);
    const rightPriority = priorityNames.indexOf(right.full_name);
    if (leftPriority !== -1 || rightPriority !== -1) {
      if (leftPriority === -1) return 1;
      if (rightPriority === -1) return -1;
      return leftPriority - rightPriority;
    }
    return left.full_name.localeCompare(right.full_name);
  });
  const existingByName = new Map(
    currentUsers
      .filter((user) => user.role === "sales_agent")
      .map((user) => [accountNameKey(user.name), user]),
  );

  return [
    ...(admin ? [admin] : []),
    ...orderedAgents.map((agent, index) => {
      const existing = existingByName.get(accountNameKey(agent.full_name));
      return {
        id: existing?.id ?? `live-agent-${agent.id}`,
        name: agent.full_name,
        email: agent.email ?? existing?.email ?? null,
        role: "sales_agent" as const,
        status: agent.active ? ("active" as const) : ("inactive" as const),
        presence: agent.active ? (existing?.presence ?? ("available" as const)) : ("offline" as const),
        avatarColor: existing?.avatarColor ?? AVATAR_COLORS[(index + 1) % AVATAR_COLORS.length],
      };
    }),
  ];
}

export function DataProvider({ children }: { children: ReactNode }) {
  const storedData = useRef<StoredData | null>(null);
  if (storedData.current === null) storedData.current = loadStoredData();

  const [users, setUsers] = useState<User[]>(
    () => storedData.current?.users ?? seedUsers
  );
  const [numbers, setNumbers] = useState<PhoneNumber[]>(
    () => storedData.current?.numbers ?? seedNumbers
  );
  const [routingRules, setRoutingRules] = useState<RoutingRule[]>(
    () => storedData.current?.routingRules ?? seedRoutingRules
  );
  const [callLogs, setCallLogs] = useState<CallLog[]>(
    () => storedData.current?.callLogs ?? seedCallLogs
  );
  const { push } = useToast();

  useEffect(() => {
    let cancelled = false;
    void fetchAgents()
      .then((liveAgents) => {
        if (cancelled) return;
        setUsers((currentUsers) => mergeLiveSalesAccounts(currentUsers, liveAgents));
      })
      .catch(() => {
        // Keep the last locally cached roster available if Supabase is temporarily unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        DATA_STORAGE_KEY,
        JSON.stringify({ users, numbers, routingRules, callLogs })
      );
    } catch {
      // Storage can be unavailable in private browsing or restrictive embeds.
    }
  }, [users, numbers, routingRules, callLogs]);

  useEffect(() => {
    const syncFromStorage = (event: StorageEvent) => {
      if (event.key !== DATA_STORAGE_KEY || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue) as StoredData;
        if (
          Array.isArray(next.users) &&
          Array.isArray(next.numbers) &&
          Array.isArray(next.routingRules) &&
          Array.isArray(next.callLogs)
        ) {
          setUsers(next.users);
          setNumbers(next.numbers);
          setRoutingRules(next.routingRules);
          setCallLogs(next.callLogs);
        }
      } catch {
        // Ignore malformed updates from another tab.
      }
    };

    window.addEventListener("storage", syncFromStorage);
    return () => window.removeEventListener("storage", syncFromStorage);
  }, []);

  const usersRef = useRef(users);
  const numbersRef = useRef(numbers);
  const routingRef = useRef(routingRules);
  usersRef.current = users;
  numbersRef.current = numbers;
  routingRef.current = routingRules;

  const setAgentPresence = useCallback((id: string, presence: Presence) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === id ? { ...u, presence } : u))
    );
  }, []);

  const simulateInboundCall = useCallback(
    (websiteNumberId: string, callerNumber: string) => {
      const number = numbersRef.current.find((n) => n.id === websiteNumberId);
      const rule = routingRef.current.find(
        (routingRule) => routingRule.websiteNumberId === websiteNumberId
      );
      const callId = uid("c");
      const availableAgents = (rule?.agentIds ?? [])
        .map((id) => usersRef.current.find((u) => u.id === id))
        .filter(
          (u): u is User =>
            !!u && u.status === "active" && u.presence !== "on_call"
        );

      if (!number || !rule || availableAgents.length === 0) {
        setCallLogs((prev) => [
          {
            id: callId,
            agentId: null,
            agentName: "Unassigned",
            callerNumber,
            websiteNumberId,
            direction: "inbound",
            timestamp: new Date().toISOString(),
            duration: 0,
            status: "missed",
          },
          ...prev,
        ]);
        push({
          title: "Call missed",
          description: !rule
            ? `${callerNumber} has no routing rule`
            : `${callerNumber} — no available agent`,
          variant: "warning",
        });
        return callId;
      }

      let target: User;
      if (rule.mode === "round_robin") {
        const nextIndex = (rule.lastAssignedIndex + 1) % rule.agentIds.length;
        const nextId = rule.agentIds[nextIndex];
        target =
          availableAgents.find((agent) => agent.id === nextId) ??
          availableAgents[0];
        setRoutingRules((prev) =>
          prev.map((routingRule) =>
            routingRule.id === rule.id
              ? { ...routingRule, lastAssignedIndex: nextIndex }
              : routingRule
          )
        );
      } else {
        target = availableAgents[0];
      }

      setCallLogs((prev) => [
        {
          id: callId,
          agentId: target.id,
          agentName: target.name,
          callerNumber,
          websiteNumberId,
          direction: "inbound",
          timestamp: new Date().toISOString(),
          duration: 0,
          status: "ringing",
        },
        ...prev,
      ]);
      push({
        title: `Incoming call for ${target.name}`,
        description: `${callerNumber} via ${number.label}`,
        variant: "info",
      });

      window.setTimeout(() => {
        const answered = Math.random() < 0.8;
        if (!answered) {
          setCallLogs((prev) =>
            prev.map((call) =>
              call.id === callId ? { ...call, status: "missed" } : call
            )
          );
          return;
        }

        setAgentPresence(target.id, "on_call");
        setCallLogs((prev) =>
          prev.map((call) =>
            call.id === callId ? { ...call, status: "ongoing" } : call
          )
        );

        const duration = 30 + Math.floor(Math.random() * 240);
        window.setTimeout(() => {
          setAgentPresence(target.id, "available");
          setCallLogs((prev) =>
            prev.map((call) =>
              call.id === callId
                ? {
                    ...call,
                    status: "completed",
                    duration,
                    recordingUrl: randomRecording(),
                  }
                : call
            )
          );
        }, Math.min(duration * 60, 9000));
      }, 4000);

      return callId;
    },
    [push, setAgentPresence]
  );

  const updateCallLog = useCallback((id: string, patch: Partial<CallLog>) => {
    setCallLogs((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
  }, []);

  const addAgent = useCallback((name: string, email: string) => {
    setUsers((prev) => [
      ...prev,
      {
        id: uid("u"),
        name,
        email,
        role: "sales_agent",
        status: "active",
        presence: "offline",
        avatarColor:
          AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      },
    ]);
  }, []);

  const removeAgent = useCallback((id: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== id));
    setNumbers((prev) =>
      prev.map((n) =>
        n.assignedAgentId === id ? { ...n, assignedAgentId: undefined } : n
      )
    );
    setRoutingRules((prev) =>
      prev.map((r) => ({
        ...r,
        agentIds: r.agentIds.filter((a) => a !== id),
      }))
    );
  }, []);

  const setAgentStatus = useCallback(
    (id: string, status: "active" | "inactive") => {
      setUsers((prev) =>
        prev.map((u) =>
          u.id === id
            ? {
                ...u,
                status,
                presence: status === "inactive" ? "offline" : u.presence,
              }
            : u
        )
      );
    },
    []
  );

  const addNumber = useCallback(
    (
      number: string,
      label: string,
      type: "website" | "agent",
      assignedAgentId?: string
    ) => {
      setNumbers((prev) => [
        ...prev.map((existing) =>
          assignedAgentId && existing.assignedAgentId === assignedAgentId
            ? { ...existing, assignedAgentId: undefined }
            : existing
        ),
        { id: uid("n"), number, label, type, assignedAgentId },
      ]);
    },
    []
  );

  const removeNumber = useCallback((id: string) => {
    setNumbers((prev) => prev.filter((n) => n.id !== id));
    setRoutingRules((prev) => prev.filter((r) => r.websiteNumberId !== id));
  }, []);

  const assignAgentNumber = useCallback(
    (numberId: string, agentId: string | undefined) => {
      setNumbers((prev) =>
        prev.map((n) => {
          if (n.id === numberId) return { ...n, assignedAgentId: agentId };
          if (agentId && n.assignedAgentId === agentId) {
            return { ...n, assignedAgentId: undefined };
          }
          return n;
        })
      );
    },
    []
  );

  const upsertRoutingRule = useCallback(
    (
      websiteNumberId: string,
      agentIds: string[],
      mode: "single" | "round_robin"
    ) => {
      setRoutingRules((prev) => {
        const exists = prev.find((r) => r.websiteNumberId === websiteNumberId);
        if (exists) {
          return prev.map((r) =>
            r.websiteNumberId === websiteNumberId
              ? { ...r, agentIds, mode, lastAssignedIndex: -1 }
              : r
          );
        }
        return [
          ...prev,
          {
            id: uid("r"),
            websiteNumberId,
            agentIds,
            mode,
            lastAssignedIndex: -1,
          },
        ];
      });
    },
    []
  );

  const placeOutboundCall = useCallback(
    (agentId: string, calleeNumber: string) => {
      const agent = usersRef.current.find((u) => u.id === agentId);
      const callId = uid("c");
      setCallLogs((prev) => [
        {
          id: callId,
          agentId,
          agentName: agent?.name ?? "Agent",
          callerNumber: calleeNumber,
          direction: "outbound",
          timestamp: new Date().toISOString(),
          duration: 0,
          status: "ringing",
        },
        ...prev,
      ]);
      return callId;
    },
    []
  );

  return (
    <DataContext.Provider
      value={{
        users,
        numbers,
        routingRules,
        callLogs,
        agents: users.filter((u) => u.role === "sales_agent"),
        addAgent,
        removeAgent,
        setAgentStatus,
        setAgentPresence,
        addNumber,
        removeNumber,
        assignAgentNumber,
        upsertRoutingRule,
        simulateInboundCall,
        placeOutboundCall,
        updateCallLog,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used within DataProvider");
  return ctx;
}
