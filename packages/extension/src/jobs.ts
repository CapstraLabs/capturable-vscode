import * as vscode from "vscode";
import type { CapturableApiClient } from "@capturable/mcp-server";

export interface TrackedJob {
  jobId: string;
  label: string;
  kind: "image" | "video";
  status: string;
  assetUrl?: string;
  error?: string;
  createdAt: string;
}

const STATE_KEY = "capturable.trackedJobs";
const MAX_TRACKED = 50;

export class JobsStore {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  constructor(private readonly state: vscode.Memento) {}

  list(): TrackedJob[] {
    return this.state.get<TrackedJob[]>(STATE_KEY, []);
  }

  async track(job: TrackedJob): Promise<void> {
    const jobs = [job, ...this.list().filter((j) => j.jobId !== job.jobId)].slice(0, MAX_TRACKED);
    await this.state.update(STATE_KEY, jobs);
    this.emitter.fire();
  }

  async update(jobId: string, patch: Partial<TrackedJob>): Promise<void> {
    const jobs = this.list().map((j) => (j.jobId === jobId ? { ...j, ...patch } : j));
    await this.state.update(STATE_KEY, jobs);
    this.emitter.fire();
  }

  async refreshAll(client: CapturableApiClient): Promise<void> {
    const jobs = this.list();
    const pending = jobs.filter((j) => j.status === "queued" || j.status === "running");
    await Promise.all(
      pending.map(async (j) => {
        try {
          const latest = await client.getJob(j.jobId);
          await this.update(j.jobId, {
            status: latest.status,
            ...(latest.assetUrl ? { assetUrl: latest.assetUrl } : {}),
            ...(latest.error ? { error: latest.error } : {}),
          });
        } catch {
          // Leave the cached status; transient API errors shouldn't wipe the view.
        }
      }),
    );
    this.emitter.fire();
  }
}

export class JobsTreeProvider implements vscode.TreeDataProvider<TrackedJob> {
  private readonly emitter = new vscode.EventEmitter<TrackedJob | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly store: JobsStore) {
    store.onDidChange(() => this.emitter.fire(undefined));
  }

  getTreeItem(job: TrackedJob): vscode.TreeItem {
    const item = new vscode.TreeItem(job.label, vscode.TreeItemCollapsibleState.None);
    item.id = job.jobId;
    item.description = job.status;
    item.contextValue = `capturable.job.${job.status}`;
    item.tooltip = job.error ?? `${job.kind} job ${job.jobId} — ${job.status}`;
    item.iconPath = iconFor(job.status);
    return item;
  }

  getChildren(element?: TrackedJob): TrackedJob[] {
    return element ? [] : this.store.list();
  }
}

function iconFor(status: string): vscode.ThemeIcon {
  switch (status) {
    case "succeeded":
      return new vscode.ThemeIcon("pass-filled", new vscode.ThemeColor("testing.iconPassed"));
    case "failed":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("testing.iconFailed"));
    case "cancelled":
      return new vscode.ThemeIcon("circle-slash");
    case "running":
      return new vscode.ThemeIcon("sync~spin");
    default:
      return new vscode.ThemeIcon("clock");
  }
}
