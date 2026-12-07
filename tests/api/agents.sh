#!/usr/bin/env bash
# End-to-end check of agent accounts (migration 0101, server/lib/agents.ts and
# proposals.ts): an admin makes an agent and its tokens; a token reaches every
# public read and the admin reads it is given, and nothing else; every write
# route the app registers refuses it but proposing; an agent is never an admin,
# never a company's member, never signed in with a password; and an admin
# approves, rejects and batch-approves what it proposes, each approval the
# admin's own write with an audit line that says whose proposal it was.
#
# LOCAL ONLY: it creates users (emails ending @agents.test), agents and
# records named "E2E Agent <run> ...", and removes them and their audit lines
# at the end. Never point it at production.
#   API=http://localhost:3000/api DB=postgresql://... bash tests/api/agents.sh
# Needs a running dev API, and psql, curl, node and npx (tsx) on the PATH.
set -u
. "$(dirname "$0")/lib.sh"
D=$(mktemp -d)
RUN=$(date +%s)
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CHECK_SHOWS=300
REC="E2E Agent $RUN"
NOBODY=00000000-0000-4000-8000-000000000000
PW='"password":"correct horse"'

cleanup() {
  psql "$DB" -qtAc "
    DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@agents.test') OR record_name LIKE 'E2E Agent %'
      OR record_id IN (SELECT id FROM users WHERE kind = 'agent' AND name LIKE 'E2E Agent %');
    DELETE FROM proposals WHERE author_id IN (SELECT id FROM users WHERE email LIKE '%@agents.test' OR (kind = 'agent' AND name LIKE 'E2E Agent %'));
    DELETE FROM users WHERE email LIKE '%@agents.test' OR (kind = 'agent' AND name LIKE 'E2E Agent %');
    DELETE FROM record_merges WHERE from_name LIKE 'E2E Agent %';
    DELETE FROM companies WHERE name LIKE 'E2E Agent %';
    DELETE FROM occupations WHERE title LIKE 'E2E Agent %';
    DELETE FROM skills WHERE name LIKE 'E2E Agent %';" >/dev/null
}
cleanup
trap 'cleanup; rm -rf "$D"' EXIT

# One request with an agent's token in place of a cookie: prints the body, then the status.
breq() { # token method path [json]
  local t=$1 m=$2 p=$3 d=${4:-}
  if [ -n "$d" ]; then curl -s -H "Authorization: Bearer $t" -X "$m" -H 'Content-Type: application/json' -d "$d" -w '\n%{http_code}' "$API$p"
  else curl -s -H "Authorization: Bearer $t" -X "$m" -w '\n%{http_code}' "$API$p"; fi
}

# --- An admin and a person -------------------------------------------------
check "sign-up admin"                  201 "$(req a POST /auth/sign-up "{\"email\":\"admin-$RUN@agents.test\",\"name\":\"Ada Admin\",$PW}")"
check "sign-up person"                 201 "$(req p POST /auth/sign-up "{\"email\":\"person-$RUN@agents.test\",\"name\":\"Pat Person\",$PW}")"
DATABASE_URL="$DB" node "$ROOT/scripts/make-admin.mjs" "admin-$RUN@agents.test" >/dev/null 2>&1
expect "make-admin made the admin"     0 "$?"
check "an admin's account says person" 200 "$(req a GET /auth/me)" '"kind":"person"'

# --- Agents and tokens are an admin's ---------------------------------------
check "401 list agents signed out"     401 "$(req anon GET /admin/agents)"
check "403 list agents as a person"    403 "$(req p GET /admin/agents)"
check "403 make an agent as a person"  403 "$(req p POST /admin/agents '{}')"
OUT=$(req a POST /admin/agents '{}')
check "an agent with no name is Claude" 201 "$OUT" '"name":"Claude"'
CLAUDE=$(printf '%s' "$OUT" | j id)
expect "it is an agent's account"      agent "$(sql "SELECT kind FROM users WHERE id='$CLAUDE'")"
sql "DELETE FROM audit_log WHERE record_id='$CLAUDE'; DELETE FROM users WHERE id='$CLAUDE'" >/dev/null
OUT=$(req a POST /admin/agents "{\"name\":\"$REC\"}")
check "make a named agent"             201 "$OUT"
AG=$(printf '%s' "$OUT" | j id)
check "a token needs lanes"            400 "$(req a POST /admin/agents/$AG/tokens '{"label":"main"}')" '"field":"lanes"'
check "a lane that is not one"         400 "$(req a POST /admin/agents/$AG/tokens '{"label":"main","lanes":["people"]}')" '"field":"lanes"'
check "a token needs a label"          400 "$(req a POST /admin/agents/$AG/tokens '{"lanes":["records"]}')" '"field":"label"'
check "a token lasts a year at most"   400 "$(req a POST /admin/agents/$AG/tokens '{"label":"x","lanes":["records"],"days":400}')" '"field":"days"'
check "no token for a person"          404 "$(req a POST /admin/agents/$(sql "SELECT id FROM users WHERE email='person-$RUN@agents.test'")/tokens '{"label":"x","lanes":["records"]}')"
OUT=$(req a POST /admin/agents/$AG/tokens '{"label":"main","lanes":["records","careers","factories","postings"]}')
check "make a token"                   201 "$OUT" '"token":"'
T=$(printf '%s' "$OUT" | j token)
TID=$(printf '%s' "$OUT" | j id)
OUT=$(req a POST /admin/agents/$AG/tokens '{"label":"records only","lanes":["records"],"days":1}')
T2=$(printf '%s' "$OUT" | j token)
expect "only the token's hash is kept" 0 "$(sql "SELECT COUNT(*) FROM agent_tokens WHERE token_hash = '$T'")"
check "the list shows the tokens, not them" 200 "$(req a GET /admin/agents)" '"label":"records only"'
expect "the list never holds a token"  0 "$(req a GET /admin/agents | grep -c -- "$T")"
expect "making them is audited"        "added|token made|token made" "$(sql "SELECT string_agg(action, '|' ORDER BY at, action) FROM audit_log WHERE kind='agent' AND record_id='$AG'")"

# --- Who a token is ---------------------------------------------------------
OUT=$(breq "$T" GET /auth/me)
check "a token signs the agent in"     200 "$OUT" '"kind":"agent"'
expect "an agent is no admin"          false "$(printf '%s' "$OUT" | j user.isAdmin)"
expect "its use is noted"              t "$(sql "SELECT last_used_at IS NOT NULL FROM agent_tokens WHERE id='$TID'")"
check "a token that is not one"        401 "$(breq "not-a-token" GET /companies)"
check "a public read without a token"  200 "$(req anon GET /stats/counts)"

# --- An agent is never an admin, a member, or signed in by password ---------
AEMAIL=$(sql "SELECT email FROM users WHERE id='$AG'")
check "no password sign-in"            401 "$(req x POST /auth/sign-in "{\"email\":\"$AEMAIL\",\"password\":\"anything at all\"}")"
check "not made an admin under People" 404 "$(req a PATCH /admin/users/$AG '{"isAdmin":true}')"
check "not listed under People"        200 "$(req a GET "/admin/users?q=$(printf '%s' "$REC" | sed 's/ /%20/g')")" '"total":0'
DATABASE_URL="$DB" node "$ROOT/scripts/make-admin.mjs" "$AEMAIL" >/dev/null 2>&1
expect "make-admin refuses an agent"   1 "$?"
expect "the database refuses an admin agent" 1 "$(psql "$DB" -qtAc "UPDATE users SET is_admin = true WHERE id='$AG'" >/dev/null 2>&1; echo $?)"
COMPANY_ANY=$(sql "SELECT id FROM companies WHERE service IS NULL ORDER BY name LIMIT 1")
check "no company access by an admin"  400 "$(req a POST /admin/memberships "{\"companyId\":\"$COMPANY_ANY\",\"userId\":\"$AG\"}")"
expect "the database refuses a member agent" 1 "$(psql "$DB" -qtAc "INSERT INTO company_members (company_id, user_id, status) VALUES ('$COMPANY_ANY', '$AG', 'active')" >/dev/null 2>&1; echo $?)"
expect "nor a person's token"          1 "$(psql "$DB" -qtAc "INSERT INTO agent_tokens (user_id, token_hash, label) VALUES ((SELECT id FROM users WHERE email='person-$RUN@agents.test'), 'x$RUN', 'x')" >/dev/null 2>&1; echo $?)"

# --- Every write route the app registers refuses the token, but proposing ----
ROUTES=$(cd "$ROOT" && npx tsx server/scripts/routes.ts --mutating 2>/dev/null)
expect "the routes were listed"        t "$([ "$(printf '%s\n' "$ROUTES" | grep -c .)" -gt 60 ] && echo t || echo f)"
writes=0; wrong=""
while read -r method path; do
  [ -z "$method" ] && continue
  case "$method $path" in "POST /api/proposals"|"POST /api/proposals/$NOBODY/withdraw") continue;; esac
  writes=$((writes + 1))
  code=$(breq "$T" "$method" "${path#/api}" '{}' | tail -n1)
  [ "$code" = 403 ] || wrong="$wrong $method ${path#/api}=$code"
done <<< "$ROUTES"
expect "every write route answers 403 ($writes of them)" "" "$wrong"
expect "and changed nothing"           0 "$(sql "SELECT COUNT(*) FROM audit_log WHERE actor_id='$AG'")"

# --- The reads it may make, and the ones it may not -------------------------
for path in /companies "/factories?limit=1" /occupations /skills /skills/taxonomy /stats/counts "/search?q=weld" /explore/overview /explore/facets /industries /jobs /jobs/summary \
  /map/state-counts "/admin/records/company?q=a" "/admin/records/career/similar?name=Welder" /admin/quality /admin/paths /admin/plants/pairs /admin/intake/sources /admin/intake/review \
  /admin/postings /admin/postings/places /proposals; do
  check "reads $path"                  200 "$(breq "$T" GET "$path")"
done
for path in /admin/users /admin/memberships /admin/invites /admin/invites/past /admin/audit /admin/overview /admin/companies /admin/company-requests /admin/agents \
  /admin/proposals /me/skills /me/goals /me/applications /me/news /employer /employer/companies /employer/company-requests "/jobs/$NOBODY/applications" \
  /auth/invite/x /auth/reset/x /ADMIN/USERS "/admin/users/"; do
  check "may not read $path"           403 "$(breq "$T" GET "$path")"
done

# --- Records to propose changes to -----------------------------------------
GROUP=$(sql "SELECT slug FROM skill_groups ORDER BY position, slug LIMIT 1")
CO=$(req a POST /companies "{\"name\":\"$REC Works\"}" | j id)
DUP=$(req a POST /companies "{\"name\":\"$REC Works Inc\"}" | j id)
CA=$(req a POST /occupations "{\"title\":\"$REC Welder\"}" | j id)
CB=$(req a POST /occupations "{\"title\":\"$REC Fitter\"}" | j id)
OUT=$(req a POST /skills "{\"name\":\"$REC Tacking\",\"group\":\"$GROUP\",\"level\":1}")
check "an admin's own add still works" 201 "$OUT"
SK=$(printf '%s' "$OUT" | j id)
check "an admin's career add says a taken title" 409 "$(req a POST /occupations "{\"title\":\"$REC Welder\"}")" '"existing"'

prop() { # token json -> prints the body and status
  breq "$1" POST /proposals "$2"
}
upd() { printf '{"kind":"record_update","targetKind":"company","targetId":"%s","change":{"description":"%s"},"why":"%s","evidence":{"links":["https://example.com/about"]}}' "$CO" "$1" "${2:-Its own site says so.}"; }

# --- Who may propose ----------------------------------------------------------
check "401 propose signed out"         401 "$(req anon POST /proposals "$(upd 'Makes test parts.')")"
check "403 propose as a person"        403 "$(req p POST /proposals "$(upd 'Makes test parts.')")"
check "a proposal says why"            400 "$(prop "$T" "{\"kind\":\"record_update\",\"targetKind\":\"company\",\"targetId\":\"$CO\",\"change\":{\"description\":\"x\"}}")" '"field":"why"'
check "a record that is not there"     404 "$(prop "$T" "{\"kind\":\"record_update\",\"targetKind\":\"company\",\"targetId\":\"$NOBODY\",\"change\":{\"description\":\"x\"},\"why\":\"x\"}")"
check "a lane the token was not given" 403 "$(prop "$T2" "{\"kind\":\"ladder_link\",\"targetKind\":\"career\",\"targetId\":\"$CA\",\"change\":{\"leadsTo\":[\"$CB\"]},\"why\":\"x\"}")" '"field":"lane"'
check "the kind's own lane only"       400 "$(prop "$T" "{\"kind\":\"ladder_link\",\"lane\":\"records\",\"targetKind\":\"career\",\"targetId\":\"$CA\",\"change\":{\"leadsTo\":[]},\"why\":\"x\"}")" '"field":"lane"'
OUT=$(prop "$T" "$(upd 'Makes test parts.')")
check "the agent proposes"             201 "$OUT" '"status":"open"'
P1=$(printf '%s' "$OUT" | j id)
expect "it keeps the record as it was" null "$(printf '%s' "$OUT" | j before.description)"
expect "and which token made it"       "$TID" "$(sql "SELECT token_id FROM proposals WHERE id='$P1'")"
check "an admin may propose too"       201 "$(req a POST /proposals "$(upd 'Proposed by hand.')")"
check "the agent reads its own"        200 "$(breq "$T" GET /proposals/$P1)" "\"id\":\"$P1\""
check "but not another's"              404 "$(breq "$T" GET /proposals/$(sql "SELECT id FROM proposals WHERE author_id=(SELECT id FROM users WHERE email='admin-$RUN@agents.test')"))"
check "the agent lists its own"        200 "$(breq "$T" GET '/proposals?status=open')" '"total":1'
check "an admin lists them"            200 "$(req a GET "/admin/proposals?status=open&kind=record_update&lane=records")" "\"id\":\"$P1\""
check "a status that is not one"       400 "$(req a GET '/admin/proposals?status=done')"
check "403 approve as the agent"       403 "$(breq "$T" POST /admin/proposals/$P1/approve)"

# --- Approve: the admin's own write, as the admin, saying whose it was --------
OUT=$(req a POST /admin/proposals/$P1/approve)
check "approve"                        200 "$OUT" '"status":"approved"'
expect "the company changed"           "Makes test parts." "$(sql "SELECT description FROM companies WHERE id='$CO'")"
expect "the audit line is the admin's" "Ada Admin|edited|$REC" "$(sql "SELECT actor_name || '|' || action || '|' || (detail->'proposedBy'->>'name') FROM audit_log WHERE record_id='$CO' AND detail->>'proposal'='$P1'")"
expect "the proposal names its line"   t "$(sql "SELECT applied_audit_id = (SELECT id FROM audit_log WHERE detail->>'proposal'='$P1') AND reviewer_id IS NOT NULL AND decided_at IS NOT NULL FROM proposals WHERE id='$P1'")"
check "approved once"                  409 "$(req a POST /admin/proposals/$P1/approve)"

# --- Stale: the record changed since --------------------------------------------
P2=$(prop "$T" "$(upd 'Makes parts B.')" | j id)
P3=$(prop "$T" "$(upd 'Makes parts C.')" | j id)
check "approve the first of two"       200 "$(req a POST /admin/proposals/$P2/approve)"
check "the second is stale"            409 "$(req a POST /admin/proposals/$P3/approve)" '"status":"stale"'
expect "and nothing of it was applied" "Makes parts B." "$(sql "SELECT description FROM companies WHERE id='$CO'")"

# --- A write that refuses leaves it open ---------------------------------------
P4=$(prop "$T" "{\"kind\":\"record_update\",\"targetKind\":\"company\",\"targetId\":\"$CO\",\"change\":{\"domain\":\"not a domain\"},\"why\":\"x\"}" | j id)
check "the write's own refusal"        400 "$(req a POST /admin/proposals/$P4/approve)" '"field":"domain"'
expect "and it stays open"             open "$(sql "SELECT status FROM proposals WHERE id='$P4'")"
check "reject says why"                400 "$(req a POST /admin/proposals/$P4/reject '{}')" '"field":"reason"'
check "reject"                         200 "$(req a POST /admin/proposals/$P4/reject '{"reason":"That is not its website."}')" '"status":"rejected"'
expect "the rejection is audited"      "proposal rejected" "$(sql "SELECT action FROM audit_log WHERE kind='agent' AND detail->>'proposal'='$P4'")"

# --- Withdraw ------------------------------------------------------------------
P5=$(prop "$T" "$(upd 'Withdrawn.')" | j id)
check "the agent withdraws its own"    200 "$(breq "$T" POST /proposals/$P5/withdraw)" '"status":"withdrawn"'
check "once"                           409 "$(breq "$T" POST /proposals/$P5/withdraw)"

# --- Other names, in a batch of one kind --------------------------------------
N1=$(prop "$T" "{\"kind\":\"other_name\",\"targetKind\":\"career\",\"targetId\":\"$CA\",\"change\":{\"aliases\":[\"$REC Tack Welder\"]},\"why\":\"Postings title it so.\",\"evidence\":{\"postings\":3}}" | j id)
N2=$(prop "$T" "{\"kind\":\"other_name\",\"targetKind\":\"skill\",\"targetId\":\"$SK\",\"change\":{\"aliases\":[\"$REC Tack Welding\"]},\"why\":\"Postings name it so.\"}" | j id)
P6=$(prop "$T" "$(upd 'In the wrong batch.')" | j id)
OUT=$(req a POST /admin/proposals/approve "{\"kind\":\"other_name\",\"ids\":[\"$N1\",\"$N2\",\"$P6\"]}")
check "a batch of other names"         200 "$OUT" '"approved":2'
expect "one of another kind is refused" refused "$(printf '%s' "$OUT" | j 'results[2].status')"
expect "the career's other name"       1 "$(sql "SELECT COUNT(*) FROM occupation_aliases WHERE canonical_occupation_id='$CA' AND alias_text='$REC Tack Welder'")"
expect "the skill's other name"        1 "$(sql "SELECT COUNT(*) FROM skill_aliases WHERE canonical_skill_id='$SK' AND alias_text='$REC Tack Welding'")"
check "a batch names its kind"         400 "$(req a POST /admin/proposals/approve "{\"ids\":[\"$P6\"]}")" '"field":"kind"'

# --- A ladder link, a path, a merge, records added ------------------------------
L=$(prop "$T" "{\"kind\":\"ladder_link\",\"targetKind\":\"career\",\"targetId\":\"$CA\",\"change\":{\"leadsTo\":[\"$CB\"]},\"why\":\"Fitters come up from welding.\"}" | j id)
check "approve a ladder link"          200 "$(req a POST /admin/proposals/$L/approve)"
check "the career leads there"         200 "$(req a GET /occupations/$CA)" "\"id\":\"$CB\""
PC=$(prop "$T" "{\"kind\":\"path_change\",\"targetKind\":\"career\",\"targetId\":\"$CA\",\"change\":{\"skills\":[{\"skillId\":\"$SK\"}]},\"why\":\"Every posting asks for it.\"}" | j id)
check "approve a path change"          200 "$(req a POST /admin/proposals/$PC/approve)"
expect "the path has the skill"        1 "$(sql "SELECT COUNT(*) FROM occupation_skills WHERE occupation_id='$CA' AND skill_id='$SK'")"
expect "the path's line says whose"    "path edited|$REC" "$(sql "SELECT action || '|' || (detail->'proposedBy'->>'name') FROM audit_log WHERE record_id='$CA' AND detail->>'proposal'='$PC'")"
M=$(prop "$T" "{\"kind\":\"merge\",\"targetKind\":\"company\",\"targetId\":\"$DUP\",\"change\":{\"into\":\"$CO\"},\"why\":\"One company, two names.\"}" | j id)
check "approve a merge"                200 "$(req a POST /admin/proposals/$M/approve)"
expect "the duplicate is gone"         0 "$(sql "SELECT COUNT(*) FROM companies WHERE id='$DUP'")"
expect "its name kept as another"      t "$(sql "SELECT '$REC Works Inc' = ANY(aliases) FROM companies WHERE id='$CO'")"
A1=$(prop "$T" "{\"kind\":\"record_add\",\"targetKind\":\"skill\",\"change\":{\"name\":\"$REC Brazing\",\"group\":\"$GROUP\",\"level\":2},\"why\":\"Postings ask for it.\"}" | j id)
check "approve a skill added"          200 "$(req a POST /admin/proposals/$A1/approve)" "\"name\":\"$REC Brazing\""
A2=$(prop "$T" "{\"kind\":\"record_add\",\"targetKind\":\"career\",\"change\":{\"title\":\"$REC Welder\"},\"why\":\"x\"}" | j id)
check "an add that repeats a record"   409 "$(req a POST /admin/proposals/$A2/approve)" '"existing"'
A3=$(prop "$T" "{\"kind\":\"record_add\",\"targetKind\":\"company\",\"change\":{\"name\":\"$REC New Co\"},\"why\":\"x\"}" | j id)
check "approve a company added"        200 "$(req a POST /admin/proposals/$A3/approve)"
expect "it is there"                   1 "$(sql "SELECT COUNT(*) FROM companies WHERE name='$REC New Co'")"

# --- A factory added to a company we list: the admin's own add, run on approval ----------
check "a factory added says where it is"   400 "$(prop "$T" "{\"kind\":\"factory_add\",\"targetKind\":\"factory\",\"change\":{\"companyId\":\"$CO\",\"address\":\"1 Main St\",\"city\":\"Austin\",\"state\":\"TX\"},\"why\":\"Its site lists it.\"}")" '"field":"change"'
F=$(prop "$T" "{\"kind\":\"factory_add\",\"targetKind\":\"factory\",\"change\":{\"companyId\":\"$CO\",\"name\":\"$REC Works Buda\",\"address\":\"1 Main St\",\"city\":\"Buda\",\"state\":\"TX\",\"zip\":\"78610\",\"latitude\":30.08,\"longitude\":-97.84,\"products\":\"Wall panels\",\"status\":\"under construction\",\"openedYear\":2026},\"why\":\"Its site lists it.\",\"evidence\":[\"https://example.com/buda\"]}" | j id)
check "approve a factory added"            200 "$(req a POST /admin/proposals/$F/approve)" "\"name\":\"$REC Works Buda\""
expect "it is there, with its depth"       "Buda|TX|Wall panels|under construction|2026" "$(sql "SELECT city || '|' || state || '|' || products || '|' || status || '|' || opened_year FROM factories WHERE name = '$REC Works Buda'")"
expect "its line says who proposed it"     1 "$(sql "SELECT COUNT(*) FROM audit_log WHERE record_name = '$REC Works Buda' AND action = 'added' AND detail ->> 'proposal' = '$F'")"
F2=$(prop "$T" "{\"kind\":\"factory_add\",\"targetKind\":\"factory\",\"change\":{\"companyId\":\"$CO\",\"name\":\"$REC Works Buda\",\"city\":\"Buda\",\"state\":\"TX\",\"latitude\":30.08,\"longitude\":-97.84},\"why\":\"Again.\"}" | j id)
check "one that repeats a factory"         409 "$(req a POST /admin/proposals/$F2/approve)" '"existing"'

# --- Kinds applied by hand --------------------------------------------------------
B=$(prop "$T" "{\"kind\":\"board_line\",\"change\":{\"company\":\"$REC Works\",\"system\":\"greenhouse\",\"board\":\"e2e\"},\"why\":\"It posts on Greenhouse.\"}" | j id)
check "a board line is applied by hand"    400 "$(req a POST /admin/proposals/$B/approve)" 'applied by hand'
expect "both stay listed, open"            "open|open" "$(sql "SELECT string_agg(status, '|') FROM proposals WHERE id IN ('$F2', '$B')")"

# --- Revoked and run out -------------------------------------------------------------
OUT=$(req a POST /admin/agents/$AG/tokens '{"label":"short","lanes":["records"]}')
T3=$(printf '%s' "$OUT" | j token); T3ID=$(printf '%s' "$OUT" | j id)
check "a fresh token works"            200 "$(breq "$T3" GET /auth/me)"
check "revoke it"                      200 "$(req a DELETE /admin/agents/$AG/tokens/$T3ID)" '"revokedAt":"'
check "a revoked token is refused"     401 "$(breq "$T3" GET /companies)"
sql "UPDATE agent_tokens SET expires_at = now() - interval '1 minute' WHERE token_hash = encode(sha256(convert_to('$T2', 'UTF8')), 'hex')" >/dev/null
check "a token that ran out is refused" 401 "$(breq "$T2" GET /companies)"
check "revoke the agent"               200 "$(req a DELETE /admin/agents/$AG)" '"revoked":2'
check "its tokens stop working"        401 "$(breq "$T" GET /companies)"
expect "its proposals stay"            t "$(sql "SELECT COUNT(*) > 0 FROM proposals WHERE author_id='$AG'")"

finish
