"use client";

import React, { useState } from "react";
import { ArrowRight, Check, Copy, Users, Gift, CheckIcon } from "lucide-react";
import Link from "next/link";
import { useReferrals } from "@/hooks/useReferrals";
import type { ReferralsSummary } from "@/lib/contracts/referrals";
import { REFERRAL_PROGRAM, REFERRED_STATUS_LABEL, referralLink } from "@/lib/referrals/program";
import { ACCOUNT_HUB } from "@/lib/appRoutes";
import Image from "next/image";
import { animalAvatarSrc } from "@/components/ui/modal/accountUi";

interface ReferralInputProps {
  onReferralCodeEntered?: (code: string) => void;
  disabled?: boolean;
}

export function ReferralInput({
  onReferralCodeEntered,
  disabled,
}: ReferralInputProps) {
  const [referralCode, setReferralCode] = useState("");
  const [validationState, setValidationState] = useState<
    "idle" | "loading" | "valid" | "invalid"
  >("idle");
  const [referrerInfo, setReferrerInfo] = useState<{
    username: string;
    refereePoints: number;
    referrerPoints: number;
  } | null>(null);

  const validateReferralCode = async (code: string) => {
    if (!code.trim()) {
      setValidationState("idle");
      setReferrerInfo(null);
      return;
    }

    setValidationState("loading");
    try {
      const response = await fetch("/api/referral", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ referralCode: code.trim() }),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.valid) {
          setValidationState("valid");
          setReferrerInfo({
            username: data.referrer.username,
            refereePoints: data.bonus.refereePoints,
            referrerPoints: data.bonus.referrerPoints,
          });
          onReferralCodeEntered?.(code.trim());
        } else {
          setValidationState("invalid");
          setReferrerInfo(null);
        }
      } else {
        setValidationState("invalid");
        setReferrerInfo(null);
      }
    } catch (error) {
      console.error("Error validating referral code:", error);
      setValidationState("invalid");
      setReferrerInfo(null);
    }
  };

  const handleInputChange = (value: string) => {
    setReferralCode(value);

    // Debounce validation
    const timeoutId = setTimeout(() => {
      validateReferralCode(value);
    }, 500);

    return () => clearTimeout(timeoutId);
  };

  const getInputBorderColor = () => {
    switch (validationState) {
      case "valid":
        return "border-green-500 focus:border-green-400";
      case "invalid":
        return "border-red-500 focus:border-red-400";
      case "loading":
        return "border-blue-500 focus:border-blue-400";
      default:
        return "border-gray-600 focus:border-purple-500";
    }
  };

  return (
    <div className="w-full">
      {/* Input Section */}
      <div className="relative">
        <label className="block text-sm font-medium text-gray-300 mb-2">
          Referral Code (Optional)
        </label>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center">
            <Users className="w-5 h-5 text-gray-400" />
          </div>
          <input
            type="text"
            value={referralCode}
            onChange={(e) => handleInputChange(e.target.value)}
            disabled={disabled}
            placeholder="Enter referral code"
            className={`w-full pl-10 pr-10 py-3 bg-gray-800 text-white rounded-lg transition-all duration-200 ${getInputBorderColor()} disabled:opacity-50 disabled:cursor-not-allowed`}
          />

          {/* Status Icon */}
          <div className="absolute inset-y-0 right-0 pr-3 flex items-center">
            {validationState === "loading" && (
              <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
            )}
            {validationState === "valid" && (
              <Check className="w-5 h-5 text-green-500" />
            )}
            {validationState === "invalid" && (
              <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center">
                <span className="text-white text-xs">✕</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Validation Messages */}
      {validationState === "valid" && referrerInfo && (
        <div className="mt-3 p-3 bg-green-600/20 border border-green-500/30 rounded-lg">
          <div className="flex items-center gap-2 mb-2">
            <Gift className="w-4 h-4 text-green-400" />
            <span className="text-green-400 font-medium text-sm">
              Valid Referral Code!
            </span>
          </div>
          <div className="text-sm text-green-300">
            <p>
              Referred by:{" "}
              <span className="font-semibold">{referrerInfo.username}</span>
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div className="bg-green-700/30 p-2 rounded">
                <p className="text-green-400">You will get</p>
                <p className="font-bold">
                  +{referrerInfo.refereePoints} points
                </p>
              </div>
              <div className="bg-green-700/30 p-2 rounded">
                <p className="text-green-400">They will get</p>
                <p className="font-bold">
                  +{referrerInfo.referrerPoints} points
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {validationState === "invalid" && (
        <div className="mt-3 p-3 bg-red-600/20 border border-red-500/30 rounded-lg">
          <p className="text-red-400 text-sm">
            Invalid referral code. Please check and try again.
          </p>
        </div>
      )}

      {/* Information Box */}
      <div className="mt-4 p-4 bg-gray-800 rounded-lg border border-gray-700">
        <h4 className="text-white font-medium text-sm mb-2">
          How Referrals Work
        </h4>
        <ul className="text-xs text-gray-400 space-y-1">
          <li>• Direct signup: 50 points</li>
          <li>• Signup with referral: 100 points for you</li>
          <li>• Referrer gets: 150 MORE points (bonus)</li>
          <li>• Leave empty if you dont have a referral code</li>
        </ul>
      </div>
    </div>
  );
}

/**
 * Referrals tab of the Account popup (designer PR #7, design/js/shell.js `account:` -> referrals): the
 * invite link, Ready to claim and Active traders, the newest referrals with their status, and
 * "Open referrals and earnings". Numbers from GET /api/referrals (signed-in Privy session); without
 * one (Phantom-only) it shows just the link. Earnings stay $0 until the program's earnings start.
 */
export function ReferralShare({
  referralCode,
  onNavigate,
}: {
  referralCode?: string;
  /** Closes the popup when a link inside it is followed. */
  onNavigate?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { data } = useReferrals();
  const code = data?.code ?? referralCode ?? "";
  const link = data?.link ?? (code ? referralLink(code) : "");

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  if (!link) return null;
  return <ReferralShareView link={link} data={data ?? null} copied={copied} onCopy={() => void copy()} onNavigate={onNavigate} />;
}

/** Presentation only. */
export function ReferralShareView({
  link,
  data,
  copied,
  onCopy,
  onNavigate,
}: {
  link: string;
  data: ReferralsSummary | null;
  copied: boolean;
  onCopy: () => void;
  onNavigate?: () => void;
}) {
  const live = data?.earnings.live ?? REFERRAL_PROGRAM.earningsLive;
  const claimable = data?.earnings.claimableUsd ?? 0;
  const recent = data?.traders.slice(0, 3) ?? [];
  const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <>
      <div className="rx-raised flex flex-col gap-3 p-4">
        <div>
          <h3 className="rx-h3">Your invite link</h3>
          <p className="rx-small mb-0 mt-1">
            {live
              ? "Earn a share of the trading fees paid by traders you invite."
              : "Invite traders and see how much they trade. You get 150 points for each sign-up, and referral earnings start soon."}
          </p>
        </div>
        <div className="rx-input pr-1.5">
          <input
            className="rx-num text-[13px]"
            readOnly
            value={link}
            aria-label="Referral link"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            onClick={onCopy}
            className="rx-btn rx-btn--secondary rx-btn--s shrink-0"
            aria-label={copied ? "Referral link copied" : "Copy referral link"}
          >
            {copied ? (
              <CheckIcon className="size-3.5 text-rx-up" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      {data ? (
        <>
          <div className="acct-stats">
            <div className="rx-well acct-stat">
              <span className="acct-stat__label">Ready to claim</span>
              <span className={`acct-stat__value rx-num${claimable > 0 ? " is-up" : ""}`}>{money(claimable)}</span>
            </div>
            <div className="rx-well acct-stat">
              <span className="acct-stat__label">Active traders</span>
              <span className="acct-stat__value rx-num">{data.activeTraders.toLocaleString("en-US")}</span>
            </div>
          </div>

          <h3 className="rx-h3">Recent referrals</h3>
          {recent.length ? (
            <div className="flex flex-col gap-2">
              {recent.map((r) => (
                <div key={r.username} className="rx-flat acct-ref-row">
                  <div className="acct-ref-row__u">
                    <Image src={animalAvatarSrc(r.username)} alt="" width={30} height={30} className="acct-rav" />
                    <div className="min-w-0">
                      <b>{r.username}</b>
                      <span>{REFERRED_STATUS_LABEL[r.status].label}</span>
                    </div>
                  </div>
                  <span className={`rx-num ${r.earnedUsd > 0 ? "text-rx-up" : "text-rx-text-3"}`}>
                    {r.earnedUsd > 0 ? `+${money(r.earnedUsd)}` : "$0.00"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="rx-small m-0">Nobody has joined with your link yet. Share it to invite your first trader.</p>
          )}
        </>
      ) : null}

      <Link
        className="rx-btn rx-btn--primary rx-btn--block ac-link"
        href={ACCOUNT_HUB.referrals}
        onClick={onNavigate}
      >
        <span>Open referrals and earnings</span>
        <ArrowRight className="size-3.5" aria-hidden="true" />
      </Link>
    </>
  );
}
