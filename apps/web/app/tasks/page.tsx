"use client";

import { useEffect, useLayoutEffect, useState, useMemo, useCallback, useRef } from "react";
import {
  Plus,
  Check,
  Timer,
  Play,
  Pause,
  Search,
  Hourglass,
  ChevronDown,
  X,
  Trash2,
  Layers,
  Repeat,
  Pencil,
} from "lucide-react";
import { CustomDatePicker, CustomTimePicker } from "@/components/ui/CustomDateTimePicker";
import { useReactiveInvalidation } from "@/features/runtime/hooks/useReactiveInvalidation";
import {
  CACHE_TTLS,
  getCacheEntry,
  invalidateCacheByPrefix,
  invalidateCacheByTags,
  removeCacheEntry,
  setCacheEntry,
} from "@/lib/clientCache";
import {
  buildRecurringSeriesList,
  deduplicateActiveRecurringTasks,
  formatRecurringLabel,
  getRecurringSeriesKey,
  RecurringRule,
} from "@/features/tasks/recurringUtils";

interface Subtask {
  id?: string;
  title: string;
  done: boolean;
}

interface TaskItem {
  id: string;
  title: string;
  description?: string;
  priority: "high" | "medium" | "low";
  status: "pending" | "in_progress" | "waiting" | "blocked" | "completed";
  dueDate?: string;
  dueTime?: string;
  completedAt?: string;
  subtasks: Subtask[];
  blockReason?: string;
  estimatedDuration?: number;
  energyCost?: number;
  goalId?: string | null;
  recurring?: RecurringRule | null;
  recurringParentId?: string | null;
}

type TabFilter = "all" | "in_progress" | "todo" | "waiting" | "completed" | "recurring";
type ViewMode = "my_tasks" | "backlog";
type FocusMode = "controlled" | "immersive";
type RecurrencePreset = "none" | "daily" | "weekly" | "biweekly" | "triweekly" | "custom";

const WEEKDAY_PILLS = [
  { day: 0, label: "Sun" },
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
];

const FEEDBACK_EFFORT_WORDS = [
  { value: 1, label: "Light" },
  { value: 2, label: "Easy" },
  { value: 3, label: "Solid" },
  { value: 4, label: "Hard" },
  { value: 5, label: "Heavy" },
];

const FEEDBACK_ENERGY_WORDS = [
  { value: 1, label: "Drained" },
  { value: 2, label: "Low" },
  { value: 3, label: "Steady" },
  { value: 4, label: "Sharp" },
  { value: 5, label: "Peak" },
];

function ruleToPreset(rule?: RecurringRule | null): {
  preset: RecurrencePreset;
  interval: string;
  unit: "day" | "week";
  daysOfWeek: number[];
  timesPerDay: number;
} {
  if (!rule) {
    return { preset: "none", interval: "1", unit: "day", daysOfWeek: [1, 3, 5], timesPerDay: 1 };
  }
  const interval = Math.max(1, Number(rule.interval) || 1);
  const tpd = Math.max(1, Number(rule.timesPerDay) || 1);
  const days =
    Array.isArray(rule.daysOfWeek) && rule.daysOfWeek.length > 0 ? rule.daysOfWeek : [1];

  if (rule.type === "daily" && interval === 1) {
    return { preset: "daily", interval: "1", unit: "day", daysOfWeek: days, timesPerDay: tpd };
  }
  if (rule.type === "weekly") {
    if (interval === 1) {
      return { preset: "weekly", interval: "1", unit: "week", daysOfWeek: days, timesPerDay: tpd };
    }
    if (interval === 2) {
      return { preset: "biweekly", interval: "2", unit: "week", daysOfWeek: days, timesPerDay: tpd };
    }
    if (interval === 3) {
      return { preset: "triweekly", interval: "3", unit: "week", daysOfWeek: days, timesPerDay: tpd };
    }
  }
  return {
    preset: "custom",
    interval: String(interval),
    unit: rule.unit === "week" ? "week" : "day",
    daysOfWeek: days,
    timesPerDay: tpd,
  };
}

function formatTaskTimePill(dueTime?: string, durationMins?: number): string | null {
  if (!dueTime || !dueTime.includes(":")) return null;
  const [hRaw, mRaw] = dueTime.split(":").map(Number);
  const h = Number.isFinite(hRaw) ? hRaw : 0;
  const m = Number.isFinite(mRaw) ? mRaw : 0;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  const timeLabel = `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
  if (durationMins && durationMins > 0) {
    return `${timeLabel} · ${durationMins}m`;
  }
  return timeLabel;
}

export default function ExecutePage() {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<TabFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("my_tasks");
  const [focusMode, setFocusMode] = useState<FocusMode>("controlled");

  // Focus Timer State
  const [activeFocusTaskId, setActiveFocusTaskId] = useState<string | null>(null);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timerSecondsLeft, setTimerSecondsLeft] = useState(45 * 60);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // Create / Edit Task Modal State
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingSeriesMode, setEditingSeriesMode] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDescription, setNewTaskDescription] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<"high" | "medium" | "low">("medium");
  const [newTaskStatus, setNewTaskStatus] = useState<"pending" | "in_progress" | "waiting">("pending");
  const [newTaskDueDate, setNewTaskDueDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [newTaskDueTime, setNewTaskDueTime] = useState("");
  const [recurrencePreset, setRecurrencePreset] = useState<RecurrencePreset>("none");
  const [recurrenceInterval, setRecurrenceInterval] = useState("2");
  const [recurrenceUnit, setRecurrenceUnit] = useState<"day" | "week">("day");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([1, 3, 5]);
  const [recurrenceTimesPerDay, setRecurrenceTimesPerDay] = useState<number>(1);
  const [newTaskGoalId, setNewTaskGoalId] = useState<string | null>(null);
  const [newTaskEnergyCost, setNewTaskEnergyCost] = useState(3);
  const [newTaskDuration, setNewTaskDuration] = useState("45");
  const [newTaskSubtasks, setNewTaskSubtasks] = useState<string[]>([]);
  const [newSubtaskInput, setNewSubtaskInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableGoals, setAvailableGoals] = useState<any[]>([]);

  const useIsomorphicLayoutEffect =
    typeof window !== "undefined" ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const cachedTasks = getCacheEntry<TaskItem[]>("tasks:list");
    if (cachedTasks && Array.isArray(cachedTasks.data)) {
      setTasks(cachedTasks.data);
      setLoading(false);
    }
    const cachedGoals = getCacheEntry<any[]>("goals:list");
    if (cachedGoals && Array.isArray(cachedGoals.data)) {
      setAvailableGoals(cachedGoals.data);
    }
  }, []);

  useEffect(() => {
    const cachedGoals = getCacheEntry<any[]>("goals:list");
    if (cachedGoals?.isFresh) return;
    fetch("/api/goals/list")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setAvailableGoals(data);
          setCacheEntry("goals:list", data, {
            ...CACHE_TTLS.goals,
            tags: ["goals", "dashboard", "world"],
          });
        }
      })
      .catch((err) => console.error("Failed to fetch goals for task form:", err));
  }, []);

  // Task Details Modal
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);

  // Post-Task Energy Feedback Modal
  const [feedbackTask, setFeedbackTask] = useState<{
    id: string;
    title: string;
    actualDurationMinutes?: number;
  } | null>(null);
  const [feedbackDifficulty, setFeedbackDifficulty] = useState<number>(3);
  const [feedbackEnergy, setFeedbackEnergy] = useState<number | "">("");

  const searchInputRef = useRef<HTMLInputElement>(null);

  // 1. Fetch Tasks from Database API
  const fetchTasks = useCallback(async (force = false) => {
    const cached = getCacheEntry<TaskItem[]>("tasks:list");
    if (!force && cached?.isFresh) {
      setTasks(cached.data);
      setLoading(false);
      return;
    }
    try {
      const res = await fetch("/api/tasks/list?filter=all", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        const rawList = (json.all || []).filter((t: any) => {
          const st = (t.status || "pending").toLowerCase();
          return st !== "deleted" && st !== "archived" && !t.deletedAt;
        });

        const mapped: TaskItem[] = rawList.map((t: any) => {
          const rawStatus = (t.status || "pending").toLowerCase();
          let normalizedStatus: TaskItem["status"] = "pending";
          if (rawStatus === "completed") normalizedStatus = "completed";
          else if (rawStatus === "in_progress") normalizedStatus = "in_progress";
          else if (rawStatus === "waiting" || rawStatus === "blocked") normalizedStatus = "waiting";
          else normalizedStatus = "pending";

          const rawPriority = (t.priority || "medium").toLowerCase();
          const normalizedPriority: TaskItem["priority"] =
            rawPriority === "high" ? "high" : rawPriority === "low" ? "low" : "medium";

          const subtasks: Subtask[] = Array.isArray(t.subtasks)
            ? t.subtasks.map((s: any, idx: number) => ({
                id: s._id || s.id || `sub-${idx}`,
                title: typeof s === "string" ? s : s.title || "",
                done: Boolean(s.done),
              }))
            : [];

          return {
            id: String(t._id || t.id),
            title: t.title || "Untitled Task",
            description: t.description || "",
            priority: normalizedPriority,
            status: normalizedStatus,
            dueDate: t.dueDate || undefined,
            dueTime: t.dueTime || undefined,
            completedAt: t.completedAt
              ? new Date(t.completedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : undefined,
            subtasks,
            blockReason: t.blockReason || undefined,
            estimatedDuration: t.metadata?.estimatedDuration || 45,
            energyCost: t.metadata?.energyCost || 3,
            goalId: t.goalId ? String(t.goalId) : null,
            recurring: t.recurring || null,
            recurringParentId: t.recurringParentId ? String(t.recurringParentId) : null,
          };
        });

        setTasks(mapped);
        setCacheEntry("tasks:list", mapped, {
          ...CACHE_TTLS.tasks,
          tags: ["tasks", "dashboard", "calendar", "surface"],
        });
      }
    } catch (e) {
      console.error("Failed to fetch tasks for execute workspace:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTasks(false);
  }, [fetchTasks]);

  useReactiveInvalidation({
    tags: ["tasks", "dashboard", "surface", "all"],
    onInvalidate: () => {
      removeCacheEntry("tasks:list");
      void fetchTasks(true);
    },
  });

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === "Escape") {
        setIsTaskModalOpen(false);
        setSelectedTask(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Timer Effect
  useEffect(() => {
    if (isTimerRunning && timerSecondsLeft > 0) {
      timerRef.current = setInterval(() => {
        setTimerSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isTimerRunning, timerSecondsLeft]);

  const focusedTask = useMemo(() => {
    if (activeFocusTaskId) {
      const match = tasks.find((t) => t.id === activeFocusTaskId);
      if (match) return match;
    }
    return (
      tasks.find((t) => t.status === "in_progress") ||
      tasks.find((t) => t.status === "pending") ||
      tasks[0] ||
      null
    );
  }, [tasks, activeFocusTaskId]);

  const formatTimer = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  // Modal helpers
  const resetModalForm = (defaultRecurring = false) => {
    setEditingTaskId(null);
    setEditingSeriesMode(false);
    setNewTaskTitle("");
    setNewTaskDescription("");
    setNewTaskPriority("medium");
    setNewTaskStatus("pending");
    setNewTaskDueDate(new Date().toISOString().split("T")[0]);
    setNewTaskDueTime("");
    setRecurrencePreset(defaultRecurring ? "daily" : "none");
    setRecurrenceInterval("2");
    setRecurrenceUnit("day");
    setRecurrenceDays([1, 3, 5]);
    setRecurrenceTimesPerDay(1);
    setNewTaskGoalId(null);
    setNewTaskEnergyCost(3);
    setNewTaskDuration("45");
    setNewTaskSubtasks([]);
    setNewSubtaskInput("");
  };

  const openCreateModal = (defaultRecurring = false) => {
    resetModalForm(defaultRecurring);
    setIsTaskModalOpen(true);
  };

  const openEditModal = (task: TaskItem, asSeries = false) => {
    setEditingTaskId(task.id);
    setEditingSeriesMode(asSeries || Boolean(task.recurring));
    setNewTaskTitle(task.title);
    setNewTaskDescription(task.description || "");
    setNewTaskPriority(task.priority);
    setNewTaskStatus(
      task.status === "in_progress"
        ? "in_progress"
        : task.status === "waiting" || task.status === "blocked"
          ? "waiting"
          : "pending"
    );
    setNewTaskDueDate(task.dueDate || new Date().toISOString().split("T")[0]);
    setNewTaskDueTime(task.dueTime || "");
    const parsed = ruleToPreset(task.recurring);
    setRecurrencePreset(parsed.preset);
    setRecurrenceInterval(parsed.interval);
    setRecurrenceUnit(parsed.unit);
    setRecurrenceDays(parsed.daysOfWeek);
    setRecurrenceTimesPerDay(parsed.timesPerDay);
    setNewTaskGoalId(task.goalId || null);
    setNewTaskEnergyCost(task.energyCost || 3);
    setNewTaskDuration(String(task.estimatedDuration || 45));
    setNewTaskSubtasks(task.subtasks.map((s) => s.title));
    setNewSubtaskInput("");
    setSelectedTask(null);
    setIsTaskModalOpen(true);
  };

  const buildRecurringPayload = (): RecurringRule | null => {
    if (recurrencePreset === "none") return null;
    const tpd = Math.max(1, Math.min(12, recurrenceTimesPerDay || 1));
    if (recurrencePreset === "daily") {
      return { type: "daily", interval: 1, unit: "day", timesPerDay: tpd };
    }
    if (recurrencePreset === "weekly") {
      return {
        type: "weekly",
        interval: 1,
        unit: "week",
        daysOfWeek: recurrenceDays.length > 0 ? recurrenceDays : [1],
        timesPerDay: tpd,
      };
    }
    if (recurrencePreset === "biweekly") {
      return {
        type: "weekly",
        interval: 2,
        unit: "week",
        daysOfWeek: recurrenceDays.length > 0 ? recurrenceDays : [1],
        timesPerDay: tpd,
      };
    }
    if (recurrencePreset === "triweekly") {
      return {
        type: "weekly",
        interval: 3,
        unit: "week",
        daysOfWeek: recurrenceDays.length > 0 ? recurrenceDays : [1],
        timesPerDay: tpd,
      };
    }
    return {
      type: "custom",
      interval: Math.max(1, parseInt(recurrenceInterval, 10) || 2),
      unit: recurrenceUnit,
      timesPerDay: tpd,
    };
  };

  // Toggle Completion
  const toggleComplete = async (taskId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    const isDone = task.status === "completed";
    const newStatus: TaskItem["status"] = isDone ? "pending" : "completed";
    const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: newStatus,
              completedAt: isDone ? undefined : nowTime,
            }
          : t
      )
    );

    try {
      const res = await fetch("/api/tasks/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId,
          action: isDone ? "uncomplete" : "complete",
        }),
      });
      if (res.ok) {
        if (!isDone) {
          setFeedbackDifficulty(3);
          setFeedbackEnergy("");
          setFeedbackTask({
            id: taskId,
            title: task.title,
            actualDurationMinutes: task.estimatedDuration,
          });
        }
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "calendar", "surface"]);
        removeCacheEntry("tasks:today-focus");
        void fetchTasks(true);
      }
    } catch (err) {
      console.error("Failed to complete task on backend:", err);
      void fetchTasks(true);
    }
  };

  // Save Task (Create or Edit)
  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || isSubmitting) return;

    setIsSubmitting(true);
    const subtasksList = newTaskSubtasks.map((title) => ({ title, done: false }));
    const durMinutes = parseInt(newTaskDuration, 10) || 45;
    const recurring = buildRecurringPayload();
    const trimmedTitle = newTaskTitle.trim();
    const trimmedDesc = newTaskDescription.trim();

    if (editingTaskId) {
      const targetId = editingTaskId;
      const updateSeries = editingSeriesMode;

      setTasks((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? {
                ...t,
                title: trimmedTitle,
                description: trimmedDesc,
                priority: newTaskPriority,
                dueDate: newTaskDueDate || t.dueDate,
                dueTime: newTaskDueTime || undefined,
                recurring,
                estimatedDuration: durMinutes,
                energyCost: newTaskEnergyCost,
                subtasks: subtasksList,
              }
            : t
        )
      );
      setIsTaskModalOpen(false);

      try {
        await fetch("/api/tasks/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId: targetId,
            updateSeries,
            title: trimmedTitle,
            description: trimmedDesc,
            priority: newTaskPriority,
            dueDate: newTaskDueDate,
            dueTime: newTaskDueTime || null,
            recurring,
            goalId: newTaskGoalId || null,
            metadata: {
              energyCost: newTaskEnergyCost,
              estimatedDuration: durMinutes,
            },
            subtasks: subtasksList,
          }),
        });
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "calendar", "surface"]);
        removeCacheEntry("tasks:today-focus");
        void fetchTasks(true);
      } catch (err) {
        console.error("Failed to update task:", err);
        void fetchTasks(true);
      } finally {
        setIsSubmitting(false);
        resetModalForm();
      }
      return;
    }

    // Create new task
    const tempId = `temp-${Date.now()}`;
    const optimisticTask: TaskItem = {
      id: tempId,
      title: trimmedTitle,
      description: trimmedDesc,
      priority: newTaskPriority,
      status: newTaskStatus,
      dueDate: newTaskDueDate || undefined,
      dueTime: newTaskDueTime || undefined,
      estimatedDuration: durMinutes,
      energyCost: newTaskEnergyCost,
      recurring,
      subtasks: subtasksList,
    };

    setTasks((prev) => [optimisticTask, ...prev]);
    setIsTaskModalOpen(false);

    try {
      const res = await fetch("/api/tasks/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmedTitle,
          description: trimmedDesc,
          priority: newTaskPriority,
          status: newTaskStatus,
          dueDate: newTaskDueDate,
          dueTime: newTaskDueTime || null,
          recurring,
          goalId: newTaskGoalId || null,
          metadata: {
            energyCost: newTaskEnergyCost,
            estimatedDuration: durMinutes,
          },
          subtasks: subtasksList,
        }),
      });
      if (res.ok) {
        invalidateCacheByPrefix("calendar:");
        invalidateCacheByTags(["tasks", "dashboard", "calendar", "surface"]);
        removeCacheEntry("tasks:today-focus");
        void fetchTasks(true);
      }
    } catch (err) {
      console.error("Failed to save new task:", err);
      void fetchTasks(true);
    } finally {
      setIsSubmitting(false);
      resetModalForm();
    }
  };

  // Toggle Subtask
  const toggleSubtask = async (taskId: string, subtaskIdx: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    const updatedSubtasks = [...task.subtasks];
    if (updatedSubtasks[subtaskIdx]) {
      updatedSubtasks[subtaskIdx] = {
        ...updatedSubtasks[subtaskIdx],
        done: !updatedSubtasks[subtaskIdx].done,
      };
    }

    setTasks((prev) => {
      const next = prev.map((t) => (t.id === taskId ? { ...t, subtasks: updatedSubtasks } : t));
      setCacheEntry("tasks:list", next, {
        ...CACHE_TTLS.tasks,
        tags: ["tasks", "dashboard", "calendar", "surface"],
      });
      return next;
    });

    try {
      await fetch("/api/tasks/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId,
          subtasks: updatedSubtasks,
        }),
      });
    } catch (err) {
      console.error("Failed to update subtasks:", err);
    }
  };

  // Delete Task (Single or Entire Recurring Series)
  const handleDeleteTask = async (task: TaskItem, deleteSeries = false) => {
    const targetSeriesKey = deleteSeries ? getRecurringSeriesKey(task) : null;

    setTasks((prev) => {
      const next = prev.filter((t) => {
        if (t.id === task.id) return false;
        if (targetSeriesKey && getRecurringSeriesKey(t) === targetSeriesKey) {
          return false;
        }
        return true;
      });
      setCacheEntry("tasks:list", next, {
        ...CACHE_TTLS.tasks,
        tags: ["tasks", "dashboard", "calendar", "surface"],
      });
      return next;
    });
    if (selectedTask?.id === task.id) setSelectedTask(null);

    try {
      await fetch("/api/tasks/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: task.id, deleteSeries }),
      });
      invalidateCacheByTags(["tasks", "dashboard", "calendar", "surface"]);
      removeCacheEntry("tasks:today-focus");
      void fetchTasks(true);
    } catch (err) {
      console.error("Failed to delete task:", err);
      void fetchTasks(true);
    }
  };

  // Deduplicated & Filtered Tasks for My Tasks / Backlog
  const filteredTasks = useMemo(() => {
    let result = deduplicateActiveRecurringTasks(tasks);

    if (viewMode === "backlog") {
      result = result.filter(
        (t) => t.status === "waiting" || t.status === "pending" || !t.dueTime
      );
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description?.toLowerCase().includes(q) ||
          t.subtasks.some((s) => s.title.toLowerCase().includes(q))
      );
    }

    return result;
  }, [tasks, viewMode, searchQuery]);

  // Unique Recurring Series for Recurring Tab
  const recurringSeries = useMemo(() => {
    const allSeries = buildRecurringSeriesList(tasks);
    if (!searchQuery.trim()) return allSeries;
    const q = searchQuery.toLowerCase();
    return allSeries.filter(
      (s) =>
        s.representative.title.toLowerCase().includes(q) ||
        formatRecurringLabel(s.representative.recurring).toLowerCase().includes(q)
    );
  }, [tasks, searchQuery]);

  // Grouped task lists
  const inProgressTasks = useMemo(
    () => filteredTasks.filter((t) => t.status === "in_progress"),
    [filteredTasks]
  );

  const todoTasks = useMemo(
    () => filteredTasks.filter((t) => t.status === "pending"),
    [filteredTasks]
  );

  const waitingTasks = useMemo(
    () => filteredTasks.filter((t) => t.status === "waiting" || t.status === "blocked"),
    [filteredTasks]
  );

  const completedTasks = useMemo(
    () => filteredTasks.filter((t) => t.status === "completed"),
    [filteredTasks]
  );

  const toggleWeekday = (day: number) => {
    setRecurrenceDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
    );
  };

  return (
    <div className="relative w-full h-full min-h-full bg-[#111113] text-[#F7F5F0] p-6 lg:p-7 flex flex-col gap-5 select-none font-sans overflow-hidden">
      {/* Background Coordinate Grid */}
      <div
        className="absolute inset-0 pointer-events-none z-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(255, 255, 255, 0.022) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.022) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
          maskImage:
            "radial-gradient(ellipse 65% 60% at 50% 48%, black 15%, rgba(0,0,0,0.4) 55%, transparent 88%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 65% 60% at 50% 48%, black 15%, rgba(0,0,0,0.4) 55%, transparent 88%)",
        }}
      />

      {/* TOP HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#23242A]/80 flex-shrink-0 relative z-10">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F7F5F0]">Execute</h1>
          <div className="flex items-center bg-[#0D0D0F] p-0.5 rounded-xl border border-[#23242A] text-xs">
            <button
              type="button"
              onClick={() => setViewMode("my_tasks")}
              className={`px-3 py-1 rounded-lg transition-all ${
                viewMode === "my_tasks"
                  ? "bg-[#1E1F24] text-[#F7F5F0] font-medium shadow-sm"
                  : "text-[#C5C2BA]/70 hover:text-[#F7F5F0]"
              }`}
            >
              My Tasks
            </button>
            <button
              type="button"
              onClick={() => setViewMode("backlog")}
              className={`px-3 py-1 rounded-lg transition-all ${
                viewMode === "backlog"
                  ? "bg-[#1E1F24] text-[#F7F5F0] font-medium shadow-sm"
                  : "text-[#C5C2BA]/70 hover:text-[#F7F5F0]"
              }`}
            >
              Backlog
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex items-center w-60 sm:w-64">
            <Search size={14} className="absolute left-2.5 text-[#C5C2BA]/50 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks..."
              className="w-full bg-[#17171A] border border-[#23242A] rounded-xl pl-8 pr-9 py-1.5 text-xs text-[#F7F5F0] placeholder:text-[#C5C2BA]/40 focus:border-[#D98B2B]/50 focus:ring-0 outline-none transition-colors"
            />
            <kbd className="absolute right-2 font-mono text-[9px] px-1.5 py-0.5 rounded bg-[#111113] border border-[#23242A] text-[#C5C2BA]/60">
              ⌘F
            </kbd>
          </div>

          <button
            type="button"
            onClick={() => openCreateModal(activeTab === "recurring")}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E29D52] hover:bg-[#E29D52]/90 text-[#1A0F00] font-semibold text-xs shadow-md transition-all active:scale-95"
          >
            <Plus size={16} className="font-bold stroke-[2.5]" />
            <span>{activeTab === "recurring" ? "New Recurring" : "New Task"}</span>
          </button>
        </div>
      </div>

      {/* STATUS TABS */}
      <div className="flex items-center justify-between gap-4 flex-shrink-0 relative z-10 overflow-x-auto">
        <div className="flex items-center gap-1.5 text-xs">
          {(
            [
              { id: "all", label: "All" },
              { id: "in_progress", label: "In progress" },
              { id: "todo", label: "To do" },
              { id: "waiting", label: "Waiting" },
              { id: "completed", label: "Completed" },
              { id: "recurring", label: "Recurring", count: recurringSeries.length },
            ] as Array<{ id: TabFilter; label: string; count?: number }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === tab.id
                  ? "bg-[#1E1F24] text-[#F7F5F0] font-medium border border-[#23242A] shadow-sm"
                  : "text-[#C5C2BA]/70 hover:text-[#F7F5F0] hover:bg-[#17171A]"
              }`}
            >
              {tab.id === "recurring" && <Repeat size={12} className="text-[#D98B2B]" />}
              <span>{tab.label}</span>
              {typeof tab.count === "number" && tab.count > 0 && (
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-white/[0.06] text-stone-400">
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* HERO DEEP FOCUS BANNER */}
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 rounded-xl bg-[#17171A] border border-white/[0.07] flex-shrink-0 relative z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <Timer size={18} className="text-[#E29D52] shrink-0" />
          <span className="text-xs font-medium text-[#F7F5F0] truncate">
            {focusedTask ? focusedTask.title : "Ready for focus"}
          </span>
          <span className="text-xs text-[#C5C2BA]/60 font-mono flex-shrink-0">
            {isTimerRunning
              ? `· ${formatTimer(timerSecondsLeft)} remaining`
              : `· ${focusedTask?.estimatedDuration || 45}m`}
          </span>
        </div>

        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="flex items-center bg-[#111113] p-0.5 rounded-lg border border-[#23242A] text-[11px]">
            <button
              type="button"
              onClick={() => setFocusMode("controlled")}
              className={`px-2.5 py-1 rounded-md transition-all ${
                focusMode === "controlled"
                  ? "bg-[#1E1F24] text-[#F7F5F0] font-medium"
                  : "text-[#C5C2BA]/70 hover:text-[#F7F5F0]"
              }`}
            >
              Controlled
            </button>
            <button
              type="button"
              onClick={() => setFocusMode("immersive")}
              className={`px-2.5 py-1 rounded-md transition-all ${
                focusMode === "immersive"
                  ? "bg-[#1E1F24] text-[#F7F5F0] font-medium"
                  : "text-[#C5C2BA]/70 hover:text-[#F7F5F0]"
              }`}
            >
              Immersive
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (focusedTask) setActiveFocusTaskId(focusedTask.id);
              setIsTimerRunning(!isTimerRunning);
            }}
            className={`px-3.5 py-1.5 rounded-lg font-semibold text-xs flex items-center gap-1.5 transition-all active:scale-95 ${
              isTimerRunning
                ? "bg-[#281A10] text-[#E29D52] border border-[#E29D52]/40 hover:bg-[#342214]"
                : "bg-[#E29D52] hover:bg-[#E29D52]/90 text-[#1A0F00]"
            }`}
          >
            {isTimerRunning ? (
              <>
                <Pause size={14} className="fill-current" />
                <span>Pause Focus</span>
              </>
            ) : (
              <>
                <Play size={14} className="fill-current" />
                <span>Start Focus</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* MAIN CONTENT */}
      <div className="flex-1 w-full overflow-y-auto pr-1 flex flex-col gap-5 min-h-0 relative z-10 custom-h-scrollbar">
        {loading && (
          <div className="flex items-center justify-center py-12 text-xs text-[#85827A] font-mono">
            Loading tasks...
          </div>
        )}

        {/* RECURRING TAB (Dedicated Series CRUD) */}
        {!loading && activeTab === "recurring" && (
          <div className="flex flex-col gap-3">
            {recurringSeries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Repeat size={34} className="text-[#32343D] mb-3 stroke-1" />
                <p className="text-sm font-medium text-[#F7F5F0]">No recurring tasks yet</p>
                <p className="text-xs text-[#85827A] mt-1 max-w-sm">
                  Create habits or repeatable tasks that run daily, weekly, biweekly, triweekly, or multiple times a day.
                </p>
                <button
                  type="button"
                  onClick={() => openCreateModal(true)}
                  className="mt-4 px-4 py-2 rounded-xl bg-[#E29D52] text-[#1A0F00] text-xs font-semibold"
                >
                  Create recurring task
                </button>
              </div>
            ) : (
              recurringSeries.map(({ seriesKey, representative, completedCount }) => {
                const cadenceLabel = formatRecurringLabel(representative.recurring);
                return (
                  <div
                    key={seriesKey}
                    onClick={() => openEditModal(representative, true)}
                    className="p-3.5 rounded-xl bg-[#17171A] hover:bg-[#1C1D22] border border-white/[0.07] hover:border-white/[0.12] transition-all cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center shrink-0">
                        <Repeat size={13} className="text-[#E29D52]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-[#F7F5F0] truncate">
                            {representative.title}
                          </span>
                          {cadenceLabel && (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white/[0.06] text-stone-300">
                              {cadenceLabel}
                            </span>
                          )}
                          {representative.priority === "high" && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#D98B2B]/15 text-[#ffb86c]">
                              High
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 text-xs text-stone-400 mt-0.5 font-mono">
                          {representative.dueDate && <span>Next: {representative.dueDate}</span>}
                          {representative.dueTime && <span>· {representative.dueTime}</span>}
                          <span>· {representative.estimatedDuration || 45}m</span>
                          {completedCount > 0 && <span>· {completedCount} completed</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditModal(representative, true);
                        }}
                        className="p-2 rounded-lg text-stone-400 hover:text-[#F7F5F0] hover:bg-white/[0.06] transition-colors"
                        title="Edit recurring series"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteTask(representative, true);
                        }}
                        className="p-2 rounded-lg text-stone-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        title="Delete recurring series"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* EMPTY STATE FOR STANDARD TABS */}
        {!loading && activeTab !== "recurring" && filteredTasks.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Layers size={36} className="text-[#32343D] mb-3 stroke-1" />
            <p className="text-sm font-medium text-[#F7F5F0]">No tasks in this view</p>
            <p className="text-xs text-[#85827A] mt-1 max-w-sm">
              Use + New Task to add a task or switch tabs above.
            </p>
          </div>
        )}

        {/* SECTION 1: IN PROGRESS (Natural flat card — no side stripe) */}
        {activeTab !== "recurring" &&
          (activeTab === "all" || activeTab === "in_progress") &&
          inProgressTasks.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-xs font-medium text-[#C5C2BA]/70 px-1 select-none">
                In progress
              </h2>

              {inProgressTasks.map((task) => {
                const completedSubtasks = task.subtasks.filter((s) => s.done).length;
                const totalSubtasks = task.subtasks.length;
                const isHigh = task.priority === "high";
                const cadence = formatRecurringLabel(task.recurring);

                return (
                  <div
                    key={task.id}
                    onClick={() => setSelectedTask(task)}
                    className="p-3.5 rounded-xl bg-[#17171A] hover:bg-[#1C1D22] border border-white/[0.07] hover:border-white/[0.12] transition-all cursor-pointer flex items-center justify-between gap-4 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => toggleComplete(task.id, e)}
                        title="Mark as completed"
                        className="group/check"
                      >
                        <div
                          className={`w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 transition-colors ${
                            isHigh
                              ? "border-[#D98B2B]/70 bg-[#D98B2B]/15 group-hover/check:border-emerald-400"
                              : "border-white/20 group-hover/check:border-emerald-400"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isHigh ? "bg-[#E29D52]" : "bg-stone-300"
                            }`}
                          />
                        </div>
                      </button>

                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-[#F7F5F0] truncate">
                            {task.title}
                          </span>
                          {cadence && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-stone-300 shrink-0">
                              <Repeat size={10} className="text-[#E29D52]" />
                              {cadence}
                            </span>
                          )}
                          {task.priority === "high" && (
                            <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#D98B2B]/12 text-[#ffb86c] shrink-0">
                              High
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 text-xs text-[#C5C2BA]/60 mt-0.5 font-mono flex-wrap">
                          {task.dueTime ? (
                            <span className="px-1.5 py-0.5 rounded bg-[#D98B2B]/12 text-[#ffb86c]">
                              {formatTaskTimePill(task.dueTime, task.estimatedDuration)}
                            </span>
                          ) : task.dueDate ? (
                            <span>Due {task.dueDate}</span>
                          ) : (
                            <span>Today</span>
                          )}
                          {totalSubtasks > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                {completedSubtasks} of {totalSubtasks} subtasks
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveFocusTaskId(task.id);
                          setTimerSecondsLeft((task.estimatedDuration || 45) * 60);
                          setIsTimerRunning(true);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#E29D52] hover:bg-[#E29D52]/10 border border-[#E29D52]/25 transition-all"
                      >
                        Focus
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        {/* SECTION 2: TO DO */}
        {activeTab !== "recurring" &&
          (activeTab === "all" || activeTab === "todo") &&
          todoTasks.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-xs font-medium text-[#C5C2BA]/70 px-1 select-none">
                To do
              </h2>

              {todoTasks.map((task) => {
                const completedSubtasks = task.subtasks.filter((s) => s.done).length;
                const totalSubtasks = task.subtasks.length;
                const cadence = formatRecurringLabel(task.recurring);

                return (
                  <div
                    key={task.id}
                    onClick={() => setSelectedTask(task)}
                    className="p-3.5 rounded-xl bg-[#17171A]/90 hover:bg-[#1C1D22] border border-white/[0.06] hover:border-white/[0.11] transition-all cursor-pointer flex items-center justify-between gap-4 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => toggleComplete(task.id, e)}
                        title="Click to complete"
                        className="w-4 h-4 rounded-full border border-[#3E4049] hover:border-[#D98B2B] flex items-center justify-center flex-shrink-0 transition-colors"
                      />

                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-[#F7F5F0] truncate">
                            {task.title}
                          </span>
                          {cadence && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-md bg-white/[0.06] text-stone-300 shrink-0">
                              <Repeat size={10} className="text-[#E29D52]" />
                              {cadence}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 text-xs text-[#C5C2BA]/60 mt-0.5 font-mono flex-wrap">
                          {task.dueTime && (
                            <span className="px-1.5 py-0.5 rounded bg-[#D98B2B]/12 text-[#ffb86c]">
                              {formatTaskTimePill(task.dueTime, task.estimatedDuration)}
                            </span>
                          )}
                          {task.dueDate ? (
                            <span>{task.dueDate}</span>
                          ) : !task.dueTime ? (
                            <span>Anytime</span>
                          ) : null}
                          {totalSubtasks > 0 && (
                            <>
                              <span>·</span>
                              <span>
                                {completedSubtasks} of {totalSubtasks} subtasks
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {task.priority === "high" && (
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-[#D98B2B]/12 text-[#ffb86c]">
                          High
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        {/* SECTION 3: WAITING (Natural flat card — no side stripe) */}
        {activeTab !== "recurring" &&
          (activeTab === "all" || activeTab === "waiting") &&
          waitingTasks.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-xs font-medium text-[#C5C2BA]/70 px-1 select-none">
                Waiting
              </h2>

              {waitingTasks.map((task) => (
                <div
                  key={task.id}
                  onClick={() => setSelectedTask(task)}
                  className="p-3.5 rounded-xl bg-[#17171A]/90 hover:bg-[#1C1D22] border border-white/[0.06] hover:border-white/[0.11] transition-all cursor-pointer flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-4 h-4 rounded-full border border-amber-500/35 flex items-center justify-center flex-shrink-0">
                      <Hourglass size={10} className="text-amber-400" />
                    </div>

                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-medium text-[#F7F5F0] truncate">
                        {task.title}
                      </span>
                      <span className="text-xs text-stone-400 mt-0.5">
                        {task.blockReason || "Waiting on prerequisite."}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

        {/* SECTION 4: COMPLETED */}
        {activeTab !== "recurring" &&
          (activeTab === "all" || activeTab === "completed") &&
          completedTasks.length > 0 && (
            <details className="flex flex-col gap-2 pt-2 border-t border-[#23242A]/60" open>
              <summary className="text-xs font-medium text-[#C5C2BA]/70 px-1 cursor-pointer select-none flex items-center gap-1.5 list-none">
                <ChevronDown size={14} className="text-emerald-400" />
                <span>Completed ({completedTasks.length})</span>
              </summary>

              <div className="flex flex-col gap-2 mt-2">
                {completedTasks.map((task) => (
                  <div
                    key={task.id}
                    onClick={() => setSelectedTask(task)}
                    className="p-3 rounded-xl bg-[#111113]/70 border border-white/[0.05] flex items-center justify-between text-xs cursor-pointer hover:bg-[#17171A]/60 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => toggleComplete(task.id, e)}
                        title="Click to restore"
                        className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center shrink-0 hover:bg-emerald-500/40 transition-colors"
                      >
                        <Check size={11} className="font-bold stroke-[3]" />
                      </button>

                      <span className="text-[#C5C2BA] line-through truncate">
                        {task.title}
                      </span>
                    </div>

                    <span className="font-mono text-[11px] text-[#C5C2BA]/50 shrink-0 ml-2">
                      {task.completedAt ? `Completed ${task.completedAt}` : "Completed"}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
      </div>

      {/* NEW / EDIT TASK MODAL */}
      {isTaskModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-[#141518] border border-[#23242A] rounded-2xl w-full max-w-2xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#23242A] bg-[#17181C]">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsTaskModalOpen(false)}
                  className="w-8 h-8 rounded-full bg-[#1F2023] border border-[#2A2B2F] flex items-center justify-center text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#2A2B2F] transition-colors"
                >
                  <X size={16} />
                </button>
                <h2 className="text-lg font-bold text-[#F7F5F0] tracking-tight">
                  {editingTaskId ? "Edit Task" : "New Task"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsTaskModalOpen(false)}
                className="text-xs text-[#85827A] hover:text-[#C5C2BA] font-medium"
              >
                Close
              </button>
            </div>

            <form
              onSubmit={handleSaveTask}
              className="flex-1 overflow-y-auto p-6 space-y-6 custom-h-scrollbar"
            >
              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  What needs to be done?
                </label>
                <div className="space-y-2.5">
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="Task title..."
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    className="w-full bg-[#18191E] border border-[#262830] rounded-xl px-4 py-3 text-sm font-semibold text-[#F7F5F0] placeholder:text-[#55534E] focus:border-[#E29D52] focus:outline-none transition-colors"
                  />
                  <textarea
                    placeholder="Add context or notes... (optional)"
                    value={newTaskDescription}
                    onChange={(e) => setNewTaskDescription(e.target.value)}
                    className="w-full bg-[#18191E] border border-[#262830] rounded-xl px-4 py-2.5 text-xs text-[#C5C2BA] placeholder:text-[#55534E] focus:border-[#E29D52] focus:outline-none transition-colors min-h-[70px] resize-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  Schedule
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CustomDatePicker
                    value={newTaskDueDate}
                    onChange={(val) => setNewTaskDueDate(val)}
                  />
                  <CustomTimePicker
                    value={newTaskDueTime}
                    onChange={(val) => setNewTaskDueTime(val)}
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  Priority
                </label>
                <div className="grid grid-cols-3 gap-2.5">
                  {(["low", "medium", "high"] as const).map((p) => {
                    const isSelected = newTaskPriority === p;
                    const colors = {
                      low: isSelected
                        ? "border-[#A0A2A8]/50 text-[#C5C2BA] bg-[#22242B]"
                        : "border-[#262830] text-[#71737D] bg-[#18191E]",
                      medium: isSelected
                        ? "border-[#E29D52] text-[#E29D52] bg-[#E29D52]/10"
                        : "border-[#262830] text-[#71737D] bg-[#18191E]",
                      high: isSelected
                        ? "border-[#E29D52] text-[#ffb86c] bg-[#E29D52]/15"
                        : "border-[#262830] text-[#71737D] bg-[#18191E]",
                    };
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setNewTaskPriority(p)}
                        className={`py-2.5 rounded-xl border font-bold text-xs capitalize transition-all ${colors[p]}`}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* REPEATS (Full Flexible Cadence Builder) */}
              <div className="space-y-3">
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block">
                  Repeats
                </label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: "none", label: "None" },
                      { id: "daily", label: "Daily" },
                      { id: "weekly", label: "Weekly" },
                      { id: "biweekly", label: "Biweekly" },
                      { id: "triweekly", label: "Triweekly" },
                      { id: "custom", label: "Custom" },
                    ] as const
                  ).map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setRecurrencePreset(rt.id)}
                      className={`px-3.5 py-2 rounded-xl border text-xs transition-colors font-semibold ${
                        recurrencePreset === rt.id
                          ? "bg-[#E29D52]/10 border-[#E29D52] text-[#E29D52]"
                          : "bg-[#18191E] border-[#262830] text-[#71737D] hover:bg-[#22242B]"
                      }`}
                    >
                      {rt.label}
                    </button>
                  ))}
                </div>

                {(recurrencePreset === "weekly" ||
                  recurrencePreset === "biweekly" ||
                  recurrencePreset === "triweekly") && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {WEEKDAY_PILLS.map((w) => {
                      const active = recurrenceDays.includes(w.day);
                      return (
                        <button
                          key={w.day}
                          type="button"
                          onClick={() => toggleWeekday(w.day)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                            active
                              ? "bg-[#E29D52]/15 border-[#E29D52]/60 text-[#F5E6C8]"
                              : "bg-[#18191E] border-[#262830] text-stone-400 hover:text-stone-200"
                          }`}
                        >
                          {w.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {recurrencePreset === "custom" && (
                  <div className="flex items-center gap-2.5 bg-[#18191E] border border-[#262830] rounded-xl px-3.5 py-2 max-w-fit">
                    <span className="text-xs text-[#85827A]">Every</span>
                    <input
                      type="number"
                      min="1"
                      max="365"
                      value={recurrenceInterval}
                      onChange={(e) => setRecurrenceInterval(e.target.value)}
                      className="bg-[#111113] border border-[#262830] text-center font-bold text-xs text-[#F7F5F0] rounded-lg w-14 py-1 focus:border-[#E29D52] focus:outline-none"
                    />
                    <div className="flex items-center gap-1">
                      {(["day", "week"] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => setRecurrenceUnit(u)}
                          className={`px-2.5 py-1 rounded-lg text-xs border ${
                            recurrenceUnit === u
                              ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52]"
                              : "bg-[#111113] border-[#262830] text-stone-400"
                          }`}
                        >
                          {u === "day" ? "days" : "weeks"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {recurrencePreset !== "none" && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-xs text-[#85827A]">Times per day:</span>
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRecurrenceTimesPerDay(n)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition-colors ${
                          recurrenceTimesPerDay === n
                            ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52] font-bold"
                            : "bg-[#18191E] border-[#262830] text-stone-400"
                        }`}
                      >
                        {n}×
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* SUBTASKS */}
              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  Subtasks ({newTaskSubtasks.length})
                </label>
                {newTaskSubtasks.length > 0 && (
                  <div className="space-y-1.5 mb-2.5">
                    {newTaskSubtasks.map((st, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#18191E] border border-[#262830] text-xs text-[#F7F5F0]"
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#E29D52] flex-shrink-0" />
                          <span className="truncate">{st}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setNewTaskSubtasks(newTaskSubtasks.filter((_, idx) => idx !== i))
                          }
                          className="text-[#85827A] hover:text-rose-400 p-0.5 ml-2"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add a subtask..."
                    value={newSubtaskInput}
                    onChange={(e) => setNewSubtaskInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (newSubtaskInput.trim()) {
                          setNewTaskSubtasks([...newTaskSubtasks, newSubtaskInput.trim()]);
                          setNewSubtaskInput("");
                        }
                      }
                    }}
                    className="flex-1 bg-[#18191E] border border-[#262830] rounded-xl px-3.5 py-2.5 text-xs text-[#F7F5F0] placeholder:text-[#55534E] focus:border-[#E29D52] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newSubtaskInput.trim()) {
                        setNewTaskSubtasks([...newTaskSubtasks, newSubtaskInput.trim()]);
                        setNewSubtaskInput("");
                      }
                    }}
                    className="w-10 rounded-xl bg-[#E29D52]/10 border border-[#E29D52]/30 flex items-center justify-center text-[#E29D52] hover:bg-[#E29D52]/20 transition-colors"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              {/* LINK TO GOAL */}
              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  Link to Goal
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setNewTaskGoalId(null)}
                    className={`px-4 py-2 rounded-xl border text-xs transition-colors font-semibold ${
                      newTaskGoalId === null
                        ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52]"
                        : "bg-[#18191E] border-[#262830] text-[#71737D] hover:bg-[#22242B]"
                    }`}
                  >
                    None
                  </button>
                  {availableGoals.map((g: any) => {
                    const gId = g.id || g._id;
                    const isSelected = newTaskGoalId === gId;
                    return (
                      <button
                        key={gId}
                        type="button"
                        onClick={() => setNewTaskGoalId(gId)}
                        className={`px-4 py-2 rounded-xl border text-xs transition-colors font-semibold max-w-[280px] truncate ${
                          isSelected
                            ? "bg-[#E29D52]/15 border-[#E29D52] text-[#E29D52]"
                            : "bg-[#18191E] border-[#262830] text-[#71737D] hover:bg-[#22242B]"
                        }`}
                      >
                        {g.title}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ESTIMATED DURATION */}
              <div>
                <label className="text-[10px] font-bold text-[#85827A] uppercase tracking-widest block mb-2">
                  Estimated Duration
                </label>
                <div className="flex items-center bg-[#18191E] border border-[#262830] rounded-xl px-4 py-2.5 focus-within:border-[#E29D52] transition-colors max-w-sm">
                  <Timer size={16} className="text-[#85827A] mr-3" />
                  <input
                    type="number"
                    min="5"
                    step="5"
                    placeholder="Minutes (e.g. 45)"
                    value={newTaskDuration}
                    onChange={(e) => setNewTaskDuration(e.target.value)}
                    className="flex-1 bg-transparent text-xs font-bold text-[#F7F5F0] focus:outline-none placeholder:text-[#55534E]"
                  />
                  <span className="text-xs font-bold text-[#85827A] ml-2">min</span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting || !newTaskTitle.trim()}
                  className="w-full py-3.5 rounded-xl bg-[#E29D52] hover:bg-[#E29D52]/90 disabled:opacity-50 text-[#1A0F00] font-bold text-xs uppercase tracking-wider transition-all shadow-lg"
                >
                  {isSubmitting
                    ? "Saving..."
                    : editingTaskId
                      ? "Save Changes"
                      : "Create Task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TASK DETAIL MODAL */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-[#17171A] border border-[#23242A] rounded-2xl w-full max-w-lg p-5 sm:p-6 shadow-2xl flex flex-col gap-4">
            <div className="flex items-start justify-between pb-3 border-b border-[#23242A]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#D98B2B]">
                    {selectedTask.status.replace("_", " ")}
                  </span>
                  {selectedTask.recurring && (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-stone-300">
                      <Repeat size={10} className="text-[#E29D52]" />
                      {formatRecurringLabel(selectedTask.recurring)}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-semibold text-[#F7F5F0] mt-0.5">
                  {selectedTask.title}
                </h3>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedTask, Boolean(selectedTask.recurring))}
                  className="p-1.5 rounded-lg text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition-colors"
                  title="Edit"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedTask(null)}
                  className="p-1.5 rounded-lg text-[#85827A] hover:text-[#F7F5F0] hover:bg-[#23242A] transition-colors"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-mono uppercase tracking-wider text-[#C5C2BA]/70 mb-2">
                Subtasks ({selectedTask.subtasks.filter((s) => s.done).length} /{" "}
                {selectedTask.subtasks.length})
              </h4>
              {selectedTask.subtasks.length === 0 ? (
                <p className="text-xs text-[#85827A] italic">No subtasks defined.</p>
              ) : (
                <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                  {selectedTask.subtasks.map((st, i) => (
                    <div
                      key={st.id || i}
                      onClick={() => toggleSubtask(selectedTask.id, i)}
                      className="flex items-center gap-2.5 p-2 rounded-lg bg-[#111113] border border-[#23242A] cursor-pointer hover:border-[#383A40] transition-colors"
                    >
                      <div
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                          st.done
                            ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
                            : "border-[#3E4049]"
                        }`}
                      >
                        {st.done && <Check size={10} className="stroke-[3]" />}
                      </div>
                      <span
                        className={`text-xs ${
                          st.done ? "text-[#77756F] line-through" : "text-[#F7F5F0]"
                        }`}
                      >
                        {st.title}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#23242A]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDeleteTask(selectedTask, false)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 border border-rose-500/20 transition-colors"
                >
                  <Trash2 size={13} />
                  <span>{selectedTask.recurring ? "Delete this" : "Delete"}</span>
                </button>
                {selectedTask.recurring && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteTask(selectedTask, true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 transition-colors"
                  >
                    <span>Delete series</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void toggleComplete(selectedTask.id);
                    setSelectedTask(null);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#23242A] hover:bg-[#2F3038] text-xs font-medium text-[#F7F5F0] transition-colors"
                >
                  {selectedTask.status === "completed" ? "Mark Pending" : "Mark Completed"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFocusTaskId(selectedTask.id);
                    setTimerSecondsLeft((selectedTask.estimatedDuration || 45) * 60);
                    setIsTimerRunning(true);
                    setSelectedTask(null);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#E29D52] hover:bg-[#E29D52]/90 text-[#1A0F00] font-semibold text-xs shadow transition-all active:scale-95"
                >
                  Start Focus
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* POST-TASK ENERGY FEEDBACK MODAL (Word Scales) */}
      {feedbackTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#151518] p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#F7F5F0]">How did that feel?</h3>
              <p className="text-xs text-[#85827A] mt-0.5 truncate">{feedbackTask.title}</p>
            </div>
            <div>
              <label className="block text-xs text-stone-300 mb-2">Effort</label>
              <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
                {FEEDBACK_EFFORT_WORDS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFeedbackDifficulty(opt.value)}
                    className={`py-1.5 rounded-lg text-[11px] font-medium transition ${
                      feedbackDifficulty === opt.value
                        ? "bg-[#27231D] text-[#F7E7CE] ring-1 ring-[#E29D52]/55"
                        : "text-stone-400 hover:text-stone-200 hover:bg-white/[0.04]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs text-stone-300 mb-2">
                Energy now (optional)
              </label>
              <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0E0F12] border border-white/[0.06]">
                {FEEDBACK_ENERGY_WORDS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setFeedbackEnergy(feedbackEnergy === opt.value ? "" : opt.value)
                    }
                    className={`py-1.5 rounded-lg text-[11px] font-medium transition ${
                      feedbackEnergy === opt.value
                        ? "bg-[#202924] text-[#D7EAE0] ring-1 ring-[#6B8E7B]/50"
                        : "text-stone-400 hover:text-stone-200 hover:bg-white/[0.04]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFeedbackTask(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-[#85827A] hover:text-[#F7F5F0] hover:bg-white/[0.05]"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => {
                  const snap = feedbackTask;
                  const diff = feedbackDifficulty;
                  const eng = feedbackEnergy;
                  setFeedbackTask(null);
                  void fetch("/api/tasks/energy-feedback", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      taskId: snap.id,
                      taskDifficulty: diff,
                      ...(eng !== "" ? { currentEnergy: eng } : {}),
                      ...(snap.actualDurationMinutes
                        ? { actualDurationMinutes: snap.actualDurationMinutes }
                        : {}),
                    }),
                  }).catch(() => {});
                }}
                className="px-4 py-1.5 rounded-xl bg-[#E29D52] text-[#111113] text-xs font-semibold hover:bg-[#F0AF62]"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
