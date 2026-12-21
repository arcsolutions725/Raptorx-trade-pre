"use client";

/**
 * Account › Edit profile: the username (typed, or the linked X handle), the profile picture (upload with the
 * picture editor, or remove it to show the X picture / the animal again), and the X account (connect or
 * disconnect). Every change is saved on the server and handed back through onSaved.
 * Styles: styles/pages/account.css (.ac-pe).
 */
import { useRef, useState } from "react";
import Image from "next/image";
import { usePrivy, useUnlinkOAuth } from "@privy-io/react-auth";
import { ArrowLeft, ImagePlus, Trash2 } from "lucide-react";
import { XLogo } from "@/components/ui/XLogo";
import { showSuccessNotification } from "@/components/ui/notification";
import { removeAvatar, saveUsername, uploadAvatar } from "@/lib/profile/client";
import { USERNAME_MAX, cleanUsername, usernameProblem } from "@/lib/profile/username";
import { syncXProfile } from "@/lib/x/client";
import { AvatarEditor } from "./AvatarEditor";
import { ConnectXButton, userAvatarSrc } from "./accountUi";

export type EditableUser = {
  username: string;
  avatarUrl?: string | null;
  xUserId?: string | null;
  xUsername?: string | null;
  xAvatarUrl?: string | null;
};

/** Phone photos can be large; the editor only needs to open them. */
const MAX_PICK_BYTES = 20 * 1024 * 1024;

const isLastLogin = (e: unknown) => /at least one|only.*account|last.*account|cannot unlink/i.test(String((e as Error)?.message ?? e));

export function ProfileEditor<T extends EditableUser>({
  user,
  onSaved,
  onDone,
}: {
  user: T;
  onSaved: (user: T) => void;
  onDone: () => void;
}) {
  const { linkEmail } = usePrivy();
  const { unlink: unlinkOAuth } = useUnlinkOAuth();
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(user.username);
  const [nameBusy, setNameBusy] = useState<"name" | "x" | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const [picked, setPicked] = useState<File | null>(null);
  const [picBusy, setPicBusy] = useState(false);
  const [picError, setPicError] = useState<string | null>(null);

  const [confirmX, setConfirmX] = useState(false);
  const [xBusy, setXBusy] = useState(false);
  const [xError, setXError] = useState<{ text: string; addEmail?: boolean } | null>(null);

  const typed = cleanUsername(name);
  const problem = typed === user.username ? null : usernameProblem(typed, user.username);
  const xHandle = user.xUserId && user.xUsername ? user.xUsername : null;

  const saveName = async (change: { username: string } | { useXHandle: true }) => {
    setNameBusy("useXHandle" in change ? "x" : "name");
    setNameError(null);
    try {
      const saved = await saveUsername<T>(change);
      onSaved(saved);
      setName(saved.username);
      showSuccessNotification("Username saved", `You're now ${saved.username}.`, { position: "top-right" });
    } catch (e) {
      setNameError((e as Error).message);
    } finally {
      setNameBusy(null);
    }
  };

  const usePicture = async (image: Blob) => {
    setPicBusy(true);
    setPicError(null);
    try {
      onSaved(await uploadAvatar<T>(image));
      setPicked(null);
    } catch (e) {
      setPicError((e as Error).message);
    } finally {
      setPicBusy(false);
    }
  };

  const dropPicture = async () => {
    setPicBusy(true);
    setPicError(null);
    try {
      onSaved(await removeAvatar<T>());
    } catch (e) {
      setPicError((e as Error).message);
    } finally {
      setPicBusy(false);
    }
  };

  const disconnectX = async () => {
    if (!user.xUserId) return;
    setXBusy(true);
    setXError(null);
    try {
      await unlinkOAuth({ provider: "twitter", subject: user.xUserId });
      const synced = await syncXProfile<T>({ fresh: true });
      onSaved(synced ?? { ...user, xUserId: null, xUsername: null, xAvatarUrl: null });
      setConfirmX(false);
      showSuccessNotification("X disconnected", "Your X account is no longer linked to RaptorX.", { position: "top-right" });
    } catch (e) {
      setXError(
        isLastLogin(e)
          ? { text: "You log in with X, so it can't be removed until another way to log in is added.", addEmail: true }
          : { text: "X couldn't be disconnected. Try again." },
      );
    } finally {
      setXBusy(false);
    }
  };

  if (picked) {
    return (
      <div className="ac-pe acct-in">
        <h3 className="rx-h3 m-0">Profile picture</h3>
        <AvatarEditor file={picked} saving={picBusy} onCancel={() => setPicked(null)} onUse={(b) => void usePicture(b)} />
        {picError ? <p className="rx-help rx-help--error m-0">{picError}</p> : null}
      </div>
    );
  }

  return (
    <div className="ac-pe acct-in">
      <div className="ac-pe__head">
        <button type="button" className="rx-icon-btn rx-icon-btn--s" onClick={onDone} aria-label="Back to profile">
          <ArrowLeft className="size-4" aria-hidden="true" />
        </button>
        <h3 className="rx-h3 m-0">Edit profile</h3>
      </div>

      {/* picture */}
      <section className="rx-flat ac-pe__sec" aria-label="Profile picture">
        <span className="ac-pe__pic">
          <Image src={userAvatarSrc(user)} alt="" width={64} height={64} />
        </span>
        <div className="ac-pe__pic-t">
          <b>Profile picture</b>
          <span className="rx-small">
            {user.avatarUrl ? "Your own picture." : user.xAvatarUrl ? "Your X picture." : "The RaptorX animal for your name."}
          </span>
          <div className="ac-pe__row">
            <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" disabled={picBusy} onClick={() => fileRef.current?.click()}>
              <ImagePlus className="size-3.5" aria-hidden="true" />
              Upload picture
            </button>
            {user.avatarUrl ? (
              <button type="button" className="rx-btn rx-btn--ghost rx-btn--s" disabled={picBusy} aria-busy={picBusy || undefined} onClick={() => void dropPicture()}>
                <Trash2 className="size-3.5" aria-hidden="true" />
                Remove
              </button>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > MAX_PICK_BYTES) {
                setPicError("That file is over 20 MB. Pick a smaller picture.");
                return;
              }
              setPicError(null);
              setPicked(f);
            }}
          />
        </div>
      </section>
      {picError ? <p className="rx-help rx-help--error m-0">{picError}</p> : null}

      {/* username */}
      <section className="rx-flat ac-pe__sec ac-pe__sec--col" aria-label="Username">
        <label className="rx-field" htmlFor="ac-pe-name">
          <span className="rx-label">Username</span>
          <span className={`rx-input${problem || nameError ? " is-error" : ""}`}>
            <input
              id="ac-pe-name"
              value={name}
              maxLength={USERNAME_MAX + 1}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !problem && typed !== user.username) void saveName({ username: typed });
              }}
            />
          </span>
        </label>
        <span className={`rx-help${problem || nameError ? " rx-help--error" : ""}`}>
          {problem ?? nameError ?? "3 to 20 letters, numbers or underscores. Shown on the leaderboard and your PnL cards."}
        </span>
        <div className="ac-pe__row">
          <button
            type="button"
            className="rx-btn rx-btn--primary rx-btn--s"
            disabled={!!problem || typed === user.username || !!nameBusy}
            aria-busy={nameBusy === "name" || undefined}
            onClick={() => void saveName({ username: typed })}
          >
            {nameBusy === "name" ? <span className="rx-spin" aria-hidden="true" /> : null}
            Save name
          </button>
          {xHandle && xHandle !== user.username ? (
            <button
              type="button"
              className="rx-btn rx-btn--secondary rx-btn--s"
              disabled={!!nameBusy}
              aria-busy={nameBusy === "x" || undefined}
              onClick={() => void saveName({ useXHandle: true })}
            >
              {nameBusy === "x" ? <span className="rx-spin" aria-hidden="true" /> : <XLogo size={12} />}
              Use @{xHandle}
            </button>
          ) : null}
        </div>
      </section>

      {/* X account */}
      <section className="rx-flat ac-pe__sec ac-pe__sec--col" aria-label="X account">
        <span className="rx-label">X account</span>
        {user.xUserId ? (
          <>
            <div className="ac-pe__x">
              <span>
                <XLogo size={13} />
                {xHandle ? `@${xHandle}` : "Connected"}
              </span>
              {confirmX ? null : (
                <button type="button" className="rx-btn rx-btn--ghost rx-btn--s" onClick={() => setConfirmX(true)}>
                  Disconnect
                </button>
              )}
            </div>
            {confirmX ? (
              <div className="ac-pe__confirm" role="alert">
                <span className="rx-small">
                  Disconnect X? Your X picture and followers leave your profile and the leaderboard. Your username stays.
                </span>
                <div className="ac-pe__row">
                  <button type="button" className="rx-btn rx-btn--danger rx-btn--s" disabled={xBusy} aria-busy={xBusy || undefined} onClick={() => void disconnectX()}>
                    {xBusy ? <span className="rx-spin" aria-hidden="true" /> : null}
                    Disconnect X
                  </button>
                  <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" disabled={xBusy} onClick={() => setConfirmX(false)}>
                    Keep it
                  </button>
                </div>
              </div>
            ) : null}
            {xError ? (
              <p className="rx-help rx-help--error m-0">
                {xError.text}{" "}
                {xError.addEmail ? (
                  <button type="button" className="ac-pe__inline" onClick={() => linkEmail()}>
                    Add an email
                  </button>
                ) : null}
              </p>
            ) : null}
          </>
        ) : (
          <ConnectXButton />
        )}
      </section>
    </div>
  );
}
