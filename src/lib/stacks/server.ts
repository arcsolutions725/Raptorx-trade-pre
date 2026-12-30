import { prisma } from "@/lib/prisma";
import { slugify, type StackItem, type StackWidget } from "./catalog";
import { uniqueStackItems } from "./items";

export type StackRecord = {
  id: string;
  slug: string;
  ownerId: string;
  ownerName: string;
  name: string;
  thesis: string;
  why: string;
  category: string;
  tag: string;
  status: string;
  theme: string;
  customTheme: unknown;
  layout: StackWidget[];
  items: StackItem[];
  coverImg: string | null;
  accent: string;
  approved: boolean;
  followersCount: number;
  forksCount: number;
  forkedFromId: string | null;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
  updates: { id: string; title: string; body: string; tag: string | null; kind: string; createdAt: string }[];
  following?: boolean;
  hasNew?: boolean;
  lastUpdateTitle?: string | null;
};

function asLayout(v: unknown): StackWidget[] {
  return Array.isArray(v) ? (v as StackWidget[]) : [];
}
function asItems(v: unknown): StackItem[] {
  return uniqueStackItems(Array.isArray(v) ? (v as StackItem[]) : []);
}

export function serializeStack(
  row: {
    id: string;
    slug: string;
    ownerId: string;
    name: string;
    thesis: string;
    why: string;
    category: string;
    tag: string;
    status: string;
    theme: string;
    customTheme: unknown;
    layout: unknown;
    items: unknown;
    coverImg: string | null;
    accent: string;
    approved: boolean;
    followersCount: number;
    forksCount: number;
    forkedFromId: string | null;
    publishedAt: Date | null;
    updatedAt: Date;
    createdAt: Date;
    owner?: { username: string } | null;
    updates?: { id: string; title: string; body: string; tag: string | null; kind: string; createdAt: Date }[];
  },
  extra?: Partial<StackRecord>,
): StackRecord {
  return {
    id: row.id,
    slug: row.slug,
    ownerId: row.ownerId,
    ownerName: row.owner?.username ?? "Creator",
    name: row.name,
    thesis: row.thesis,
    why: row.why,
    category: row.category,
    tag: row.tag,
    status: row.status,
    theme: row.theme,
    customTheme: row.customTheme,
    layout: asLayout(row.layout),
    items: asItems(row.items),
    coverImg: row.coverImg,
    accent: row.accent,
    approved: row.approved,
    followersCount: row.followersCount,
    forksCount: row.forksCount,
    forkedFromId: row.forkedFromId,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updates: (row.updates ?? []).map((u) => ({
      id: u.id,
      title: u.title,
      body: u.body,
      tag: u.tag,
      kind: u.kind,
      createdAt: u.createdAt.toISOString(),
    })),
    ...extra,
  };
}

export async function uniqueSlug(name: string, keep?: string): Promise<string> {
  const base = slugify(name);
  if (keep === base) return base;
  let slug = base;
  for (let i = 0; i < 20; i++) {
    const hit = await prisma.stack.findUnique({ where: { slug } });
    if (!hit || hit.slug === keep) return slug;
    slug = `${base}-${i + 2}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export function rewardUsd(stacks: { followersCount: number; forksCount: number }[]): number {
  return stacks.reduce((sum, s) => sum + s.followersCount * 0.25 + s.forksCount * 1.5, 0);
}

export const stackInclude = {
  owner: { select: { username: true } },
  updates: { orderBy: { createdAt: "desc" as const }, take: 20 },
};
