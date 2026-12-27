"use client";

import { useState } from "react";
import {
  Briefcase,
  Plus,
  Trash2,
  Search,
  CalendarDays,
  Pencil,
  ChevronDown,
  FileText,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, orError } from "@/lib/utils";
import {
  AddApplicationModal,
  type ResumeOption,
} from "@/components/dashboard/add-application-modal";
import { Application, ApplicationStatus } from "@/types";
import { updateApplicationStatus, deleteApplication as deleteAppAction } from "@/actions/application";
import { toast } from "@/lib/store/toast";

const statusConfig: Record<
  ApplicationStatus,
  { label: string; color: string; bg: string }
> = {
  saved: {
    label: "Saved",
    color: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-500/10",
  },
  applied: {
    label: "Applied",
    color: "text-yellow-600 dark:text-yellow-400",
    bg: "bg-yellow-500/10",
  },
  interview: {
    label: "Interview",
    color: "text-purple-600 dark:text-purple-400",
    bg: "bg-purple-500/10",
  },
  offer: {
    label: "Offer",
    color: "text-green-600 dark:text-green-400",
    bg: "bg-green-500/10",
  },
  rejected: {
    label: "Rejected",
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-500/10",
  },
};

const allStatuses: ApplicationStatus[] = [
  "saved",
  "applied",
  "interview",
  "offer",
  "rejected",
];

interface ApplicationsClientProps {
  initialApplications: Application[];
  resumeOptions: ResumeOption[];
}

export function ApplicationsClient({ initialApplications, resumeOptions }: ApplicationsClientProps) {
  const [applications, setApplications] = useState<Application[]>(initialApplications);
  const [showModal, setShowModal] = useState(false);
  const [editingApp, setEditingApp] = useState<Application | undefined>(undefined);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<ApplicationStatus | "all">("all");
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  const filtered = applications.filter((app) => {
    const matchesSearch =
      app.jobTitle.toLowerCase().includes(search.toLowerCase()) ||
      app.company.toLowerCase().includes(search.toLowerCase());
    const matchesStatus =
      filterStatus === "all" || app.status === filterStatus;
    return matchesSearch && matchesStatus;
  });

  const handleStatusUpdate = async (id: string, status: ApplicationStatus) => {
    const previous = applications.find((app) => app.id === id)?.status ?? status;
    setApplications((apps) => apps.map((app) => (app.id === id ? { ...app, status } : app)));
    setOpenDropdown(null);

    const res = await orError(updateApplicationStatus(id, status));
    if (!res.success) {
      // Put back this row only, and only if it still shows the failed value:
      // anything else may have been changed, and saved, in the meantime.
      setApplications((apps) =>
        apps.map((app) => (app.id === id && app.status === status ? { ...app, status: previous } : app))
      );
      toast("Couldn't change the status", { description: res.error, type: "error" });
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this application and the resume copy kept with it?")) return;

    const res = await orError(deleteAppAction(id));
    if (res.success) {
      setApplications((apps) => apps.filter((app) => app.id !== id));
    } else {
      toast("Couldn't delete", { description: res.error, type: "error" });
    }
  };

  const handleRefresh = () => {
    // The list is state seeded from the server, so a reload picks up the saved row.
    window.location.reload();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground">
            Application Tracker
          </h2>
          <p className="text-muted-foreground">
            {applications.length === 0
              ? "Start tracking your job applications."
              : `Tracking ${applications.length} application${applications.length !== 1 ? "s" : ""}.`}
          </p>
        </div>
        <Button onClick={() => setShowModal(true)}>
          <Plus className="mr-2 h-4 w-4" />
          Add Application
        </Button>
      </div>

      {/* Filters */}
      {applications.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by job title or company..."
              className="flex h-10 w-full rounded-md border border-input bg-transparent pl-10 pr-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setFilterStatus("all")}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                filterStatus === "all"
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground"
              }`}
            >
              All ({applications.length})
            </button>
            {allStatuses.map((s) => {
              const count = applications.filter((a) => a.status === s).length;
              if (count === 0) return null;
              const cfg = statusConfig[s];
              return (
                <button
                  key={s}
                  onClick={() => setFilterStatus(s)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    filterStatus === s
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-transparent text-muted-foreground border-border hover:border-foreground hover:text-foreground"
                  }`}
                >
                  {cfg.label} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Empty State */}
      {applications.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
            <Briefcase className="h-8 w-8 text-primary" />
          </div>
          <h3 className="text-xl font-semibold text-foreground mb-2">
            No applications yet
          </h3>
          <p className="text-muted-foreground max-w-sm mb-6">
            Start by analyzing a resume against a job description, then click
            &quot;Track Application&quot; to add it here.
          </p>
          <Button onClick={() => setShowModal(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add Your First Application
          </Button>
        </div>
      )}

      {/* Application Cards */}
      {filtered.length > 0 && (
        <div className="grid grid-cols-1 gap-4">
          {filtered.map((app) => {
            const cfg = statusConfig[app.status];
            return (
              <div
                key={app.id}
                className="rounded-xl border bg-card p-5 shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-1 flex-wrap">
                      <h3 className="min-w-0 break-words text-lg font-semibold text-foreground">
                        {app.jobTitle}
                      </h3>
                      {/* Status dropdown */}
                      <div className="relative">
                        <button
                          onClick={() =>
                            setOpenDropdown(
                              openDropdown === app.id ? null : app.id
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${cfg.bg} ${cfg.color} hover:opacity-80 transition-opacity`}
                        >
                          {cfg.label}
                          <ChevronDown className="h-3 w-3" />
                        </button>
                        {openDropdown === app.id && (
                          <>
                            <div
                              className="fixed inset-0 z-10"
                              onClick={() => setOpenDropdown(null)}
                            />
                            <div className="absolute top-full left-0 mt-1 z-20 w-36 rounded-lg border bg-popover shadow-lg py-1">
                              {allStatuses.map((s) => {
                                const sc = statusConfig[s];
                                return (
                                  <button
                                    key={s}
                                    onClick={() => handleStatusUpdate(app.id, s)}
                                    className={`w-full text-left px-3 py-1.5 text-sm hover:bg-muted transition-colors ${
                                      app.status === s
                                        ? "font-medium " + sc.color
                                        : "text-foreground"
                                    }`}
                                  >
                                    {sc.label}
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    <p className="mb-2 break-words text-sm text-muted-foreground">
                      {app.company}
                    </p>

                    <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
                      <span className="flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {formatDate(app.appliedAt)}
                      </span>
                      {app.matchScore !== undefined && (
                        <span className="flex items-center gap-1.5">
                          <div className="h-1.5 w-16 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${app.matchScore}%` }}
                            />
                          </div>
                          <span className="font-medium">
                            {app.matchScore}% match
                          </span>
                        </span>
                      )}
                    </div>

                    {app.resumeLabel && (
                      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Sent: <span className="font-medium text-foreground">{app.resumeLabel}</span>
                        </span>
                        <a
                          href={`/api/export?applicationId=${app.id}&format=pdf`}
                          className="font-medium text-primary underline-offset-2 hover:underline"
                        >
                          PDF<span className="sr-only"> of the resume sent to {app.company}</span>
                        </a>
                        <a
                          href={`/api/export?applicationId=${app.id}&format=docx`}
                          className="font-medium text-primary underline-offset-2 hover:underline"
                        >
                          Word<span className="sr-only"> copy of the resume sent to {app.company}</span>
                        </a>
                      </p>
                    )}

                    {app.resumeName && (
                      <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Resume file: <span className="font-medium text-foreground">{app.resumeName}</span>
                        </span>
                      </p>
                    )}

                    {app.notes && (
                      <p className="mt-2 break-words text-sm italic text-muted-foreground">
                        &ldquo;{app.notes}&rdquo;
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-primary p-2 h-auto"
                      onClick={() => setEditingApp(app)}
                    >
                      <span className="sr-only">
                        Edit application: {app.jobTitle} at {app.company}
                      </span>
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive p-2 h-auto"
                      onClick={() => handleDelete(app.id)}
                    >
                      <span className="sr-only">
                        Delete application: {app.jobTitle} at {app.company}
                      </span>
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* No results for filter */}
      {applications.length > 0 && filtered.length === 0 && (
        <div className="text-center py-12 text-muted-foreground">
          No applications match your search.
        </div>
      )}

      <AddApplicationModal
        // Remount per record: the modal seeds its fields from useState
        // initializers, which only run on mount.
        key={editingApp?.id ?? "new"}
        isOpen={showModal || !!editingApp}
        onClose={() => {
          setShowModal(false);
          setEditingApp(undefined);
        }}
        editData={editingApp}
        resumeOptions={resumeOptions}
        resumeNameSuggestions={[
          ...new Set(applications.flatMap((a) => (a.resumeName ? [a.resumeName] : []))),
        ]}
        onSuccess={handleRefresh}
      />
    </div>
  );
}
