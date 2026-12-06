"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  createPreviewLink,
  revokePreviewLink,
} from "@/app/actions/preview-links";
import {
  Badge,
  Btn,
  Card,
  CardBody,
  CardHeader,
  Field,
  Select,
} from "@/components/save/primitives";
import type {
  PlatformPreviewLinkRow,
  PlatformPreviewMinistry,
} from "@/lib/platform-preview-admin";
import {
  DEFAULT_PREVIEW_LIFETIME_HOURS,
  PREVIEW_LIFETIME_HOURS,
  PREVIEW_SCOPE_LABELS,
  PREVIEW_SCOPES,
  type PreviewScope,
} from "@/lib/preview-links-shared";

function lifetimeLabel(hours: number) {
  return hours < 48 ? `${hours} hours` : `${hours / 24} days`;
}

function when(value: string) {
  return new Date(value).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/**
 * Administrator-only. Opens one ministry's Ministry, Staff or Donor experience
 * through a temporary read-only link. A link is shown once, when it is made:
 * SAVE keeps only its hash, so a lost link is revoked and replaced, not
 * recovered.
 */
export function PlatformPreviewPanel({
  links,
  ministries,
}: {
  links: PlatformPreviewLinkRow[];
  ministries: PlatformPreviewMinistry[];
}) {
  const [organizationId, setOrganizationId] = useState(ministries[0]?.id ?? "");
  const [lifetimeHours, setLifetimeHours] = useState<number>(
    DEFAULT_PREVIEW_LIFETIME_HOURS,
  );
  const [created, setCreated] = useState<
    Partial<Record<PreviewScope, { expiresAt: string; url: string }>>
  >({});
  const [pending, startTransition] = useTransition();

  const create = (scope: PreviewScope) =>
    startTransition(async () => {
      const result = await createPreviewLink({
        lifetimeHours,
        organizationId,
        scope,
      });
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setCreated((current) => ({
        ...current,
        [scope]: { expiresAt: result.expiresAt, url: result.url },
      }));
      toast.success(`${PREVIEW_SCOPE_LABELS[scope]} link created.`);
    });

  const revoke = (id: string) =>
    startTransition(async () => {
      const result = await revokePreviewLink(id);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      toast.success("Preview link revoked.");
    });

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Copy failed: select the link and copy it.");
    }
  };

  return (
    <Card>
      <CardHeader
        description="Review a ministry's Ministry, Staff and Donor experiences on any device, without separate accounts. Links are read-only, expire, and can be revoked. Each is shown once."
        title="Platform Preview"
      />
      <CardBody>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Ministry">
            <Select
              aria-label="Ministry to preview"
              onChange={(event) => {
                setOrganizationId(event.target.value);
                setCreated({});
              }}
              value={organizationId}
            >
              {ministries.map((ministry) => (
                <option key={ministry.id} value={ministry.id}>
                  {ministry.name}
                  {ministry.hasDemonstration ? " (with demonstration)" : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Link lasts">
            <Select
              aria-label="How long the link lasts"
              onChange={(event) => setLifetimeHours(Number(event.target.value))}
              value={lifetimeHours}
            >
              {PREVIEW_LIFETIME_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {lifetimeLabel(hours)}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <ul className="mt-5 space-y-3">
          {PREVIEW_SCOPES.map((scope) => {
            const link = created[scope];
            return (
              <li
                className="rounded-lg border border-hairline p-3"
                key={scope}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink-900">
                    {PREVIEW_SCOPE_LABELS[scope]}
                  </p>
                  <Btn
                    disabled={pending || !organizationId}
                    onClick={() => create(scope)}
                    size="sm"
                    variant={link ? "secondary" : "primary"}
                  >
                    {link ? "Create another link" : "Create preview link"}
                  </Btn>
                </div>
                {link ? (
                  <div className="mt-2 space-y-2">
                    <input
                      aria-label={`${PREVIEW_SCOPE_LABELS[scope]} preview link`}
                      className="w-full rounded-md border border-hairline bg-paper-50 px-2 py-1.5 font-mono text-micro text-ink-700"
                      onFocus={(event) => event.currentTarget.select()}
                      readOnly
                      value={link.url}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        className="save-focus-ring inline-flex h-8 items-center rounded-md border border-hairline-strong bg-surface px-3 text-caption font-semibold text-ink-800 shadow-e1 hover:bg-paper-100"
                        href={link.url}
                        rel="noreferrer noopener"
                        target="_blank"
                      >
                        Open
                      </a>
                      <Btn
                        onClick={() => copy(link.url)}
                        size="sm"
                        variant="secondary"
                      >
                        Copy
                      </Btn>
                      <span className="text-caption text-ink-400">
                        Expires {when(link.expiresAt)}
                      </span>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>

        {links.length > 0 ? (
          <div className="mt-6">
            <p className="text-caption font-semibold uppercase tracking-wide text-ink-400">
              Recent links
            </p>
            <ul className="mt-2 divide-y divide-hairline">
              {links.map((link) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                  key={link.id}
                >
                  <div className="min-w-0 text-caption text-ink-600">
                    <span className="font-semibold text-ink-800">
                      {PREVIEW_SCOPE_LABELS[link.scope]}
                    </span>{" "}
                    · {link.label ?? "Ministry"} · made {when(link.created_at)}
                    {link.created_by_name ? ` by ${link.created_by_name}` : ""}{" "}
                    · expires {when(link.expires_at)}
                  </div>
                  {link.state === "active" ? (
                    <Btn
                      disabled={pending}
                      onClick={() => revoke(link.id)}
                      size="sm"
                      variant="secondary"
                    >
                      Revoke
                    </Btn>
                  ) : (
                    <Badge tone="neutral">
                      {link.state === "revoked" ? "Revoked" : "Expired"}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
