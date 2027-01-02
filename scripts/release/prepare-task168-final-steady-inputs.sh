#!/usr/bin/env bash
set -Eeuo pipefail

# Task 168 M11 converged (post-StageB): binds the release manifest to the
# final post-retirement schema and the M11 migration file, exactly the way
# prepare-task168-stage-manifest-inputs.sh bound the StageA release to the
# r5 schema and v7 archive. Unlike that script this one does not freeze a
# fixed migration list — deploy/task168-final-steady-migrate.sh reads the
# candidate source tree directly against the live DB ledger at deploy time
# (see its L1-L4 check), so migrations after M11 do not require touching
# this binder.

# Task 172 adds shared match record/history tables; M11 remains immutable.
# 2026-09-26 adds nullable v1_auth_identities.provider_refresh_token_ciphertext (Apple revoke).
# 2026-09-27 adds v1_site_info_settings (singleton) and additive v1_inquiries guest-retention/purge columns + categories.
# 2026-09-28 Task 179 adds v1_game_roster_adjustments and v1_team_member_unavailabilities.
# 2026-10-01 Task 181: additive chat image message (enum value image + nullable v1_chat_messages.attachment_asset_id FK).
# 2026-10-01 Task 181 ②: additive chat share card (enum value share + nullable v1_chat_messages.share_card JSONB).
# 2026-10-01 Task 181 ③: additive chat file message (enum values file + nullable v1_upload_assets.original_name).
# 2026-10-01 Task 180 G12 adds v1_team_invite_links.
# 2026-10-01 Task 180 W4-V8: v1_team_invitations unique (team, user) -> pending-only partial unique + plain index.
# 2026-10-07: additive v1_tournaments.is_public with its own migration; M11 remains unchanged.
# 2026-10-10: additive place snapshot columns on v1_matches/v1_team_matches/v1_tournaments (20261010090000_v1_place_snapshots); M11 remains unchanged.
# 2026-10-11: additive v1_tournament_registrations.admin_cancel_reason/cancel_outcome (20261011090000_v1_registration_cancel_outcome); M11 remains unchanged.
# 2026-10-14 Task 20261082: additive per-game goalkeeper roles (20261014180000_v1_game_roster_goalkeepers); M11 remains unchanged.
schema=apps/v1_api/prisma/schema.prisma
m11=apps/v1_api/prisma/migrations/20260911090000_retire_tournament_fixture_tables/migration.sql
[[ -f "$schema" && -f "$m11" ]] || { echo 'Task168 final-policy source inputs missing' >&2; exit 1; }

schema_sha="$(sha256sum "$schema" | awk '{print $1}')"
m11_sha="$(sha256sum "$m11" | awk '{print $1}')"
# 2026-10-13: V1Tournament.maxPlayers nullable + additive planned_fixture_count (20261013100000_league_roster_limit_planned_fixtures); M11 remains unchanged.
# 2026-10-14: additive V1TournamentField.placeSnapshot with migration/backfill (Task 20261082).
# 2026-10-15 MD-QA #145: additive nullable V1Tournament.maxTeams (20261015180000_v1_league_optional_team_capacity); M11 remains unchanged.
# 2026-10-16: nullable V1Tournament.listImageUrl (20261016070000_league_list_image); M11 remains unchanged.
# Combined with PR #1957: nullable V1TournamentSlot.byeSortOrder.
# 2026-10-17: additive V1Match.isOnline (20261017100000_v1_match_online_classification); M11 remains unchanged.
# 2026-10-18: additive V1Tournament.requiresExplicitStart (20261018123000_v1_league_explicit_start); M11 remains unchanged.
# 2026-10-21: additive login step-up tables (20261021120000_login_step_up); M11 remains unchanged.
# 2026-10-22: additive V1Tournament.showDetailImage default true; M11 remains unchanged.
# 2026-10-22: additive V1User.sessionEpoch default 0 (20261022120000_user_session_epoch); M11 remains unchanged.
# 2026-10-28: flexible brackets add round64/round32 and tournament draft columns; M11 remains unchanged.
# 2026-10-28: six-team mode adds six_team_mode/six_team_bracket; M11 remains unchanged.
# 2026-10-29: tournament stage/group/match period overrides (v1_tournament_stage_period_settings + override columns); M11 remains unchanged.
# 2026-11-01: additive V1VerificationToken.purpose enum (20261101090000_v1_verification_token_purpose); M11 remains unchanged.
# 2026-11-03: additive V1Tournament.previousLeagueId; M11 remains unchanged.
# 2026-11-06: partial unique v1_auth_identities (user_id, provider) WHERE status = 'active' (20261106120000_v1_auth_identity_provider_active_unique); M11 remains unchanged.
# 2026-11-08: additive V1VerificationPurpose email_change (20261106180000_v1_verification_purpose_email_change); M11 remains unchanged.
# 2026-11-08: additive V1Tournament.tieBreakOrder (20261107120000_tournament_tie_break_order); M11 remains unchanged.
# 2026-11-08: additive v1_ad_campaigns, v1_ad_campaign_daily_stats and V1ContentAsset.adCampaignId (20261108130000_v1_ad_campaigns); M11 remains unchanged.
# 2026-11-20: additive V1TeamInternalMatch* tables (20261120000100_team_internal_matches); M11 remains unchanged.
# 2026-11-12: additive V1TournamentStageTieBreakSetting and V1Tournament.sixTeamDirectFinalOrder (20261111180000_tournament_stage_tie_break_settings, MD-QA #186); M11 remains unchanged.
# 2026-11-20: additive V1TeamProfile.membershipFee (20261120100000_v1_team_membership_fee); M11 remains unchanged.
# 2026-11-23: additive V1AccessToken (20261123090000_v1_access_tokens); M11 remains unchanged.
# 2026-11-27: additive V1Tournament.teamFoulThreshold (20261127090000_v1_tournament_team_foul_threshold); M11 remains unchanged.
# 2026-11-28: additive V1WidgetLiveActivity (20261128090000_v1_widget_live_activities); M11 remains unchanged.
# 2026-11-28: additive V1Tournament.showTeamFouls + V1TeamMatch.teamFoulThreshold (20261128100000_v1_team_foul_public_display); M11 remains unchanged.
# 2026-11-29: v1_tournaments.parking_info DB default dropped (20261129090000_v1_tournament_parking_info_drop_default); M11 remains unchanged.
# 2026-11-30: additive V1SmsDailySendCount + V1SmsSendCapScope (20261130090000_v1_sms_daily_send_cap); M11 remains unchanged.
# 2026-11-30: v1_tournaments.show_team_fouls DB default TRUE -> FALSE (20261130100000_v1_team_foul_display_default_off); M11 remains unchanged.
# 2026-12-07: additive V1TournamentGroupPhase.round128 (20261207090000_v1_tournament_group_phase_round128); M11 remains unchanged.
# 2026-12-07: additive V1TeamDuesSetting (20261207100000_v1_team_dues_settings); M11 remains unchanged.
# 2026-12-07: additive V1TeamRecruitment (20261207110000_v1_team_recruitments); M11 remains unchanged.
# 2026-12-07: additive V1Tournament.scoreboardDisplayOptions (20261207140000_v1_tournament_scoreboard_display_options); M11 remains unchanged.
# 2026-12-07: additive V1TeamDuesCharge + V1TeamDuesBill (20261207150000_v1_team_dues_bills); M11 remains unchanged.
# 2026-12-15: additive V1Venue, V1VenueCourt, V1VenueOpenTime, V1VenueBooking (20261215120000_venue_rental_admin); M11 remains unchanged.
# 2026-12-16: additive V1VenueOpenTime.priceWon and V1VenueBooking phone columns (20261216210000_venue_time_price_phone_booking); M11 remains unchanged.
# 2026-12-16: drop V1TeamDuesSetting + V1TeamDuesCharge + V1TeamDuesBill (20261216090000_v1_drop_team_dues); M11 remains unchanged.
# 2026-12-18: additive V1ScheduleVisibility enum value PRIVATE (20261218090000_v1_schedule_visibility_private); M11 remains unchanged.
# 2026-12-18: additive V1Team.recordsVisible (20261218120000_v1_team_records_visible); M11 remains unchanged.
# 2026-12-19: additive V1Notification.pushOpenedAt (20261219120000_v1_notification_push_opened_at); M11 remains unchanged.
# 2026-12-19: additive V1UserDailyActivity + V1DailyMetric, v1_tournament_registrations/v1_notifications created_at indexes (20261219150000_v1_daily_activity_metrics); M11 remains unchanged.
# 2026-12-19: additive V1MarketingConsentEvent + V1NotificationPreference marketing consent columns (20261219170000_v1_marketing_consent_records); M11 remains unchanged.
# 2026-12-19: additive V1PushCampaign + V1Notification.pushCampaignId (20261219160000_v1_push_campaigns); M11 remains unchanged.
# 2026-12-20: additive V1Notification.alimtalkAttemptedAt + alimtalkResultCode (20261220090000_v1_notification_alimtalk); M11 remains unchanged.
# 2026-12-20: additive V1TeamRecruitment.ageGroups (20261220100000_v1_team_recruitment_age_groups); M11 remains unchanged.
# 2026-12-20: additive V1PolicyNoticeAcknowledgement (20261220120000_v1_policy_notice_acknowledgements); M11 remains unchanged.
# 2026-12-20: additive v1_notifications (recipient_user_id, created_at DESC) index (20261220150000_v1_notification_recipient_created_at_idx); M11 remains unchanged.
# 2026-12-20: V1ChatMessage index (chat_room_id, sent_at) widened to (chat_room_id, sent_at, id) (20261220140000_v1_chat_messages_room_sent_id_index); M11 remains unchanged.
# 2026-12-20: additive V1ChatMessage.clientMessageId + (sender_user_id, client_message_id) unique, redundant (sender_user_id) index dropped (20261220180000_v1_chat_message_client_message_id); M11 remains unchanged.
# 2026-12-20: additive V1Notification.mergedCount + pushDueAt (+ index) + pushedMergedCount + pushInFlightUntil (20261220170000_v1_notification_chat_merge, 20261220190000_v1_notification_chat_pushed, 20261221090000_v1_notification_chat_push_lease); M11 remains unchanged.
# 2026-12-21: additive V1InquiryRelatedType value 'review' (20261221100000_v1_inquiry_related_type_review) and v1_game_result_participants (participant_id) index (20261221103000_v1_game_result_participant_participant_id_idx); M11 remains unchanged.
# 2026-12-21: additive v1_game_result_participants (participant_id) index (20261221103000_v1_game_result_participant_participant_id_idx); M11 remains unchanged.
# 2026-12-21: V1TeamInviteLink.expiresAt made nullable, null means no expiry (20261221120000_v1_team_invite_link_no_expiry); M11 remains unchanged.
# 2026-12-21: additive V1TeamInternalMatch.scheduleId + formedAt (20261221130000_v1_team_internal_match_attendance_vote); M11 remains unchanged.
# 2026-12-22: additive V1TournamentAward.teamId + (team_id) index + FK (20261222090000_v1_tournament_award_team_id); M11 remains unchanged.
# 2026-12-23: additive V1TeamRecruitment.gender nullable column (20261223100000_v1_team_recruitment_gender); M11 remains unchanged.
# 2026-12-24: additive place_* nullable columns on V1TeamSchedule and V1TeamInternalMatch (20261224000000_v1_schedule_place); M11 remains unchanged.
# 2026-12-24: additive place_* nullable columns on V1TeamProfile (20261224120000_v1_team_home_place); M11 remains unchanged.
# 2026-12-24: additive V1ScheduleAttendance.source (V1AttendanceSource) (20261224180000_v1_attendance_source); M11 remains unchanged.
# 2026-12-24: additive V1ScheduleAttendance.absenceId + before_absence_* and V1AttendanceSource value ABSENCE (20261224190000_v1_attendance_absence); M11 remains unchanged.
# 2026-12-29: additive V1TeamSchedule.hiddenAt nullable column (20261229120000_v1_team_schedule_hidden); M11 remains unchanged.
# 2026-12-31: additive nullable V1Tournament.substitutionRules + V1Game.substitutionRules (20261231100000_v1_substitution_rules); M11 remains unchanged.
# 2026-12-31: additive V1Venue.nearbyStation/nearbyParking/ad*, V1Team.homeVenueId, V1VenueReview (20261231120000_v1_rental_parity); M11 remains unchanged.
# 2027-01-02: additive 12 composite B-tree admin perf indexes (20270102120000_v1_admin_perf_indexes); M11 remains unchanged.
[[ ( "$schema_sha" == 9f362c7d3fba91a088f13b218651b7d557c015b9e94bd919a34e00ff86101081 \
  || "$schema_sha" == 123a6ee19850f3f85fc2fea8b2ec15a210bcd39bac4f7c381d3dd5c707f7f79c \
  || "$schema_sha" == 84655a510c3d7bbaf31d7933c6402cc803cc7ac95ff79f0c3119d58eac81d7ca \
  || "$schema_sha" == 0de421f6df73961c5777554901ebb88d1a143bcbd7e2232709e43b3b0cd529e4 \
  || "$schema_sha" == 0958e9ed6482de217485d16fcce921407722b82e06cde6b25507de68eb336dc2 \
  || "$schema_sha" == e4c1bf017271f91baa5f9c9117e74d54e062be94092533f30ff3a2dfcbe58dab \
  || "$schema_sha" == 4b573ef00caa9a14139c38d1b89a7ad40d41ee9d11eae5c1e76f5c9ce834d106 \
  || "$schema_sha" == 75826363317ca8a92a9c50c679df52748d529073b5ce6473fc0cd4a27d5a6dbf \
  || "$schema_sha" == b7a2b79a72cbff6e7e2f956b619a38be93368e14667e26464c2155ccaebe5069 \
  || "$schema_sha" == c257669603d182d1a4c9d6bebdd533b3e4490461c7a309922234b73671282b98 \
  || "$schema_sha" == 50577963c9bb1a7e7afe72fb8622e4fb2e6e07b6ff24e66e1511f470211b66ab \
  || "$schema_sha" == 31a1432d8503faa81fc6136b9fce162c4b19c80ce2c02697b20f07ef79884151 \
  || "$schema_sha" == 67638db5a02641bf1369eadc11deb9d22359983f07dc0c29ad5b5e5d7da7eaca \
  || "$schema_sha" == fdb3444fb85c3a9c0915d4acf5dc92f45ff8944d45077f309e28c13b1ce259f3 \
  || "$schema_sha" == 4d4d142bb241acc1e1c7e38fdf23bcb7a13db2d58354ce6fb24d27e7b7c64451 \
  || "$schema_sha" == f1209caebaeb9b5b7f9c7d655b9e64659455da3f5d73daa9eaebab460efba937 \
  || "$schema_sha" == af2188381f21e5e62809fbbcfbbb729ac8a89c5cb529ddced842dff8f7e5ed84 \
  || "$schema_sha" == 8f992c73e56e5112c6805e47e2316d7db0553ba8c14dc7d60db0949923d0f616 \
  || "$schema_sha" == 4ea3794c4827949a515ea50d25732d0285a08ef03b0f82ab8a15f2da92266a0d \
  || "$schema_sha" == 7611e24d188498ee9e96f1ec9c36a09f856ebd872cfcb0806af2ce20123df42e \
  || "$schema_sha" == f79ffb01dd9941ff7996a4923251c8fcb78ac1a5d62c53d9c23d1b99beda880e \
  || "$schema_sha" == cb7f7925dbcfd4b56219ab122dc18902fd213c5a62bcbac9b2a326e9dfba3af0 \
  || "$schema_sha" == e1ecb6b6b1659f40cd3db89fbb8611909d7319968c78be320b5afc6aac96e318 \
  || "$schema_sha" == b3bc8d90c79be502b837e09dc95a4906c0f3954a5f2c54001ef7f157741d0bef \
  || "$schema_sha" == 4344777ca030e85f34e6b8e8bf6f5b6863338f33add82d88c2927b0e066b5bc1 \
  || "$schema_sha" == 64222ddd4a153a2a02db99827bfef522b7c156b2347983ee31af954a87423ac2 \
  || "$schema_sha" == dd27116a9286bf009467c8abfc7f56819f0c2b38c132bda07c862ad9743d7ffa \
  || "$schema_sha" == fb1b815869d36a15452d131ed73d645fc564f6a1f76973d04751e07bb3229448 \
  || "$schema_sha" == 9ad39ea52c26ae3bd9071197f61b8b843043a6710d9c0c5e967ed9a6a5e781bf \
  || "$schema_sha" == d3b31009af609b5784d03abfbc4538b6d6ad45113b5439070828c57fd43c1b8e \
  || "$schema_sha" == a0c882e7d5cb52239a0e8518cb4ed0a14bef14d4d178932e8fd471718ea7d2f0 \
  || "$schema_sha" == 2e997540f4574fbce7e62df559fa5d1c48221f69c5065e63602d39ee901d82ba \
  || "$schema_sha" == dbb3d745b70b2ae825837d8639b8a7378192782475607efebd43f62b96bbf63b \
  || "$schema_sha" == df8a6ccbc35ed1b90ee7fe10dab5f22ded1c6146a493baa3b2bd54fed2234cc2 \
  || "$schema_sha" == f8e640c60f57b186df490a1470334ed66b4e7c72bade9eb2ae0da3f038887d76 \
  || "$schema_sha" == 001e834c2cf16c3e0106aeb6291b12cfe545e979a711fbaf6a157b6c1ae7cb6b \
  || "$schema_sha" == f419153da99ef5650d472b280a319ecb910192519e238eabcc88ca04e8e74fbb \
  || "$schema_sha" == 78f9430c0ce27da3b8b24207987ad2128d40e5865bf695637440d018484935c6 \
  || "$schema_sha" == 8f61189abd93224f4416733179af656caa3d7bbb56d3a6a8486b13ffddf9caa8 \
  || "$schema_sha" == 393c75466c201902e71d400f9af76f4c0184add02a14543561c61371ceec847f \
  || "$schema_sha" == f24c1aea3ea60f9053230b7b4dd062c318b5c27135f5a3a5a2b83571cb7b71c3 \
  || "$schema_sha" == 49c1c6af0bbe8887671747d26963fc7f8acebf75682aca1437154bdee3dc4db0 \
  || "$schema_sha" == 990db3888d9f8bd012a94f8003d5e51e968cd3969dec27a591cc120e9994a11e \
  || "$schema_sha" == 40d98233092f3d6b8dbbe9c601d2d7081ae6ec141b30cd703c00a03584474d3a \
  || "$schema_sha" == 616ec82475046627e4e58c6982c6312e95ddfd38831e44c5629a8b7eaa3d443b \
  || "$schema_sha" == 0f2588a68754399023e94bd171a0ceac4f1b3921c736ceea0ce7cc6efd2e174d \
  || "$schema_sha" == 5c1f131cad5acefe13408405bdd222141cfaffdcf53de6a1599ed6a7008baf7d \
  || "$schema_sha" == 65f3640c6129b81e1a503c6c5a2c11cbc79154e4e35acc598bed34f6110d50c1 \
  || "$schema_sha" == e6fa0c33ed33f7d3cbda7e83a4373338a801edfd8acc2e02cc6db6b38f20fe01 \
  || "$schema_sha" == 063ef4cfd11e619251ee47426b88822e7757503702a0fdc407067e3f6ae74fd8 \
  || "$schema_sha" == d33e16e5c14bdb09c43422a6216a7362bc3ff5c612c7d575e21c57047a3e4836 \
  || "$schema_sha" == a0d738fb7bd910b4d95ab07eac9b05946cd7d9821fde0e62782a3f57980e3bae \
  || "$schema_sha" == e205dab98105b25eae4555a8404f9cf801d5d733303658911ec706d0062c1418 \
  || "$schema_sha" == b0c1313b36e6a93e0f84a56a17e7950826bbd5f38b284f22eb72fb3570292960 \
  || "$schema_sha" == 82b78e0a3a1cbdb4fab8fd1809f7da903330ca0d6bd38dc97335189f5ce84112 \
  || "$schema_sha" == 082bac1bb887f76b131dbd17ac4acbb11979b79fdf2bcc957d18fc06db57b04f ) \
  && "$m11_sha" == 08eac7347cbb10fcc4ef87d31d63bd9516d5bfda281dcf5730c4f0a1985d9323 ]] \
  || { echo 'Task168 final-policy schema/M11 digest mismatch' >&2; exit 1; }

printf 'TASK168_SCHEMA_SHA256=%s\nTASK168_M11_SHA256=%s\n' "$schema_sha" "$m11_sha" >> "$GITHUB_ENV"
