/* eslint-disable @typescript-eslint/no-explicit-any */
"use client";

import Image from "next/image";
import { IconExt } from "./screenerSideUi";

/**
 * Top Tweets cards of a saved Rex Pilot report (Report.tweetsData): author, text, links, tags,
 * media and engagement. Shared by the screener sidebar report (ChatInterface) and the Full Report
 * page (app/report). Styles: styles/pages/screener-side.css (.rx-ss .ss-tw*), so the caller
 * renders it inside an .rx-ss root.
 */
export function ReportTweetCards({ tweets }: { tweets: any[] }) {
  return (
    <div className="ss-tweets">
      {tweets.map((tweet: any, idx: number) => {
        const tweeter = tweet.tweeter || {};
        const username = tweeter.userName || tweeter.username || "unknown";
        const displayName = tweeter.name || username;
        const profileImage = tweeter.publicImageUrl;
        const text = tweet.text || "";
        const isVerified = tweeter.isBlueVerified;
        const verifiedType = tweeter.verifiedType;
        const followers = tweeter.followers || 0;
        const location = tweeter.location;

        const formatNumber = (num: number) => {
          if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
          if (num >= 1000) return (num / 1000).toFixed(1) + "K";
          return num.toString();
        };

        const formatTimestamp = (timestamp: string) => {
          if (!timestamp) return "";
          const date = new Date(timestamp);
          const now = new Date();
          const diffMs = now.getTime() - date.getTime();
          const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
          const diffDays = Math.floor(diffHours / 24);

          if (diffDays > 0) return `${diffDays}d`;
          if (diffHours > 0) return `${diffHours}h`;
          return "now";
        };

        return (
          <article key={tweet.id || idx} className="ss-tw">
            <div className="ss-tw__ava">
              {profileImage ? (
                <Image
                  src={profileImage}
                  alt={`${displayName}`}
                  width={36}
                  height={36}
                />
              ) : (
                <span aria-hidden="true">
                  {displayName.charAt(0).toUpperCase()}
                </span>
              )}
            </div>

            <div className="ss-tw__main">
              <div className="ss-tw__top">
                <div className="ss-tw__who">
                  <div className="ss-tw__by">
                    <b>{displayName}</b>
                    {isVerified && (
                      <svg
                        className="ss-tw__verified"
                        viewBox="0 0 24 24"
                        role="img"
                        aria-label={`Verified ${verifiedType || "account"}`}
                      >
                        <path
                          d="M12 2l2.4 1.8 3-.2.9 2.9 2.5 1.7-.9 2.9.9 2.9-2.5 1.7-.9 2.9-3-.2L12 22l-2.4-1.8-3 .2-.9-2.9-2.5-1.7.9-2.9-.9-2.9 2.5-1.7.9-2.9 3 .2z"
                          fill="currentColor"
                        />
                        <path
                          d="M8 12.2l2.6 2.6L16.2 9"
                          fill="none"
                          stroke="#fff"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                    <span>@{username}</span>
                    {tweet.createdAt && (
                      <span>· {formatTimestamp(tweet.createdAt)}</span>
                    )}
                  </div>
                  {(followers > 0 || location) && (
                    <div className="ss-tw__sub">
                      {followers > 0 && (
                        <span className="is-fol">
                          {formatNumber(followers)} followers
                        </span>
                      )}
                      {location && (
                        <span>
                          <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            />
                            <circle cx="12" cy="9.5" r="2.5" fill="currentColor" />
                          </svg>
                          <span className="truncate">{location}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {tweet.url && (
                  <a
                    href={tweet.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ss-tw__open"
                    aria-label={`View the post by @${username} on X`}
                  >
                    View on X
                    <IconExt />
                  </a>
                )}
              </div>

              {/* Reply context */}
              {tweet.isReply && tweet.inReplyToUsername && (
                <div className="ss-tw__reply">
                  Replying to @{tweet.inReplyToUsername}
                </div>
              )}

              <p className="ss-tw__text">{text}</p>

              {tweet.entities && (
                <>
                  {tweet.entities.urls && tweet.entities.urls.length > 0 && (
                    <div className="ss-tw__urls">
                      {tweet.entities.urls.map(
                        (urlEntity: any, urlIdx: number) => (
                          <a
                            key={urlIdx}
                            href={urlEntity.expanded_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
                              <path
                                d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                              />
                            </svg>
                            {urlEntity.display_url}
                          </a>
                        )
                      )}
                    </div>
                  )}

                  {((tweet.entities.hashtags &&
                    tweet.entities.hashtags.length > 0) ||
                    (tweet.entities.user_mentions &&
                      tweet.entities.user_mentions.length > 0)) && (
                    <div className="ss-tw__tags">
                      {tweet.entities.hashtags &&
                        tweet.entities.hashtags.map(
                          (hashtag: any, hashIdx: number) => (
                            <span key={hashIdx} className="is-tag">
                              #{hashtag.text}
                            </span>
                          )
                        )}
                      {tweet.entities.user_mentions &&
                        tweet.entities.user_mentions.map(
                          (mention: any, mentionIdx: number) => (
                            <span key={mentionIdx} className="is-at">
                              @{mention.screen_name}
                            </span>
                          )
                        )}
                    </div>
                  )}
                </>
              )}

              {tweet.media?.mediaUrl && (
                <Image
                  src={tweet.media.mediaPreview || tweet.media.mediaUrl}
                  alt="Tweet media"
                  width={400}
                  height={250}
                  className="ss-tw__media"
                />
              )}

              <div className="ss-tw__meta">
                <span aria-label={`${tweet.replyCount || 0} replies`}>
                  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M4 5h16v11H9l-5 4z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                  </svg>
                  {formatNumber(tweet.replyCount || 0)}
                </span>
                <span aria-label={`${tweet.retweetCount || 0} reposts`}>
                  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M7 7h11v5M17 17H6v-5M15 4l3 3-3 3M9 20l-3-3 3-3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  {formatNumber(tweet.retweetCount || 0)}
                </span>
                <span className="is-like" aria-label={`${tweet.likeCount || 0} likes`}>
                  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z"
                      fill="currentColor"
                    />
                  </svg>
                  {formatNumber(tweet.likeCount || 0)}
                </span>
                {tweet.viewCount && (
                  <span aria-label={`${tweet.viewCount} views`}>
                    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
                    </svg>
                    {formatNumber(tweet.viewCount)}
                  </span>
                )}
                {tweet.quoteCount && tweet.quoteCount > 0 && (
                  <span aria-label={`${tweet.quoteCount} quotes`}>
                    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M7 7h4v4c0 3-1.5 5-4 6M14 7h4v4c0 3-1.5 5-4 6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    {formatNumber(tweet.quoteCount)}
                  </span>
                )}
                {tweet.bookmarkCount && tweet.bookmarkCount > 0 && (
                  <span aria-label={`${tweet.bookmarkCount} bookmarks`}>
                    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M6 3h12v18l-6-4-6 4z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinejoin="round"
                      />
                    </svg>
                    {formatNumber(tweet.bookmarkCount)}
                  </span>
                )}
              </div>

              {(tweet.source || tweet.lang !== "en") && (
                <div className="ss-tw__extra">
                  {tweet.source && (
                    <span className="truncate">via {tweet.source}</span>
                  )}
                  {tweet.lang && tweet.lang !== "en" && (
                    <span>lang: {tweet.lang}</span>
                  )}
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
