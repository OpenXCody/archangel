#!/usr/bin/env bash
# End-to-end check of new industries: the labels an admin gives a company by hand (migration 0120). The write
# through a company's own save and its refusals, the two-label limit and their order, the near-duplicate stop and
# insisting, the Companies list's filter, the public read and its counts, search, the audit line, and what a delete
# and a merge do with a company's labels. Prints one line per check and exits non-zero if any fail.
#
# LOCAL ONLY: it creates users (emails ending @newind.test), promotes one to admin with scripts/make-admin.mjs, and
# adds, merges and deletes companies named "E2E NewInd <run> ..." with labels named "Zq<run> ...". All of it, and
# the audit lines it causes, is removed at the end. Never point it at production.
#   API=http://localhost:3000/api DB=postgresql://... bash tests/api/new-industries.sh
# Needs a running dev API, and psql, curl and node on the PATH.
set -u
. "$(dirname "$0")/lib.sh"
D=$(mktemp -d)
RUN=$(date +%s)
CHECK_SHOWS=260

REC="E2E NewInd $RUN"
# A label's name is one or two words: the run's own word, then the thing.
L="Zq$RUN"
S="zq$RUN"
cleanup() {
  psql "$DB" -qtAc "
    DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@newind.test') OR record_name LIKE 'E2E NewInd %';
    DELETE FROM users WHERE email LIKE '%@newind.test';
    DELETE FROM record_merges WHERE from_name LIKE 'E2E NewInd %';
    DELETE FROM companies WHERE name LIKE 'E2E NewInd %';
    DELETE FROM new_industries WHERE name LIKE 'Zq%' OR name LIKE 'ZQ%';" >/dev/null
}
cleanup
trap 'cleanup; rm -rf "$D"' EXIT
PW='"password":"correct horse"'
enc() { node -e 'console.log(encodeURIComponent(process.argv[1]))' "$1"; }
labels_of() { sql "SELECT COALESCE(string_agg(ni.name, ' | ' ORDER BY cni.position), '') FROM company_new_industries cni JOIN new_industries ni ON ni.id = cni.new_industry_id WHERE cni.company_id = '$1'"; }
label_count() { sql "SELECT COUNT(*) FROM new_industries WHERE name = '$1'"; }

# --- Accounts and companies --------------------------------------------------
check "sign-up admin"                 201 "$(req a POST /auth/sign-up "{\"email\":\"admin-$RUN@newind.test\",\"name\":\"Ada Admin\",$PW}")"
check "sign-up person"                201 "$(req p POST /auth/sign-up "{\"email\":\"person-$RUN@newind.test\",\"name\":\"Pat Person\",$PW}")"
DATABASE_URL="$DB" node "$(cd "$(dirname "$0")/../.." && pwd)/scripts/make-admin.mjs" "admin-$RUN@newind.test" >/dev/null 2>&1
expect "make-admin made the admin"    0 "$?"

company() { # letter -> prints the id of a new company with one factory in Austin
  req a POST /companies "{\"name\":\"$REC $1\",\"factory\":{\"city\":\"Austin\",\"state\":\"TX\",\"latitude\":30.2$2,\"longitude\":-97.7$2}}" | j id
}
A=$(company A 1); B=$(company B 2); C=$(company C 3)
FA=$(sql "SELECT id FROM factories WHERE company_id='$A' LIMIT 1")
expect "three companies to label"     3 "$(sql "SELECT COUNT(*) FROM companies WHERE id IN ('$A','$B','$C')")"
check "a company starts with none"    200 "$(req anon GET /companies/$A)" '"newIndustries":\[\]'
check "and so does its row"           200 "$(req anon GET "/companies?search=$(enc "$REC A")")" '"newIndustries":\[\]'
check "and its factory"               200 "$(req anon GET /factories/$FA)" '"newIndustries":\[\]'

# --- Who may write and read --------------------------------------------------
check "401 the similar read"          401 "$(req anon GET "/admin/new-industries/similar?name=Drone")"
check "403 the similar read"          403 "$(req p GET "/admin/new-industries/similar?name=Drone")"
check "401 the write"                 401 "$(req anon PUT /companies/$A "{\"newIndustries\":[\"$L kites\"]}")"
check "403 the write"                 403 "$(req p PUT /companies/$A "{\"newIndustries\":[\"$L kites\"]}")"
check "the public read needs nobody"  200 "$(req anon GET /new-industries)" '"newIndustries":\['
expect "and is cached at the edge"    1 "$(curl -s -D - -o /dev/null "$API/new-industries" | grep -ic '^cache-control: public.*s-maxage')"

# --- The write ---------------------------------------------------------------
OUT=$(req a PUT /companies/$A "{\"newIndustries\":[\"  ${S} kites \"]}")
check "a label is given by name"      200 "$OUT" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "it is kept in sentence case"  "$L kites" "$(labels_of $A)"
expect "made by the admin"            "admin-$RUN@newind.test" "$(sql "SELECT u.email FROM new_industries ni JOIN users u ON u.id = ni.created_by WHERE ni.slug='$S-kites'")"
check "the company's record says it"  200 "$(req anon GET /companies/$A)" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
check "and its factory's record"      200 "$(req anon GET /factories/$FA)" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
check "and its factory's row"         200 "$(req anon GET "/factories?search=$(enc "$REC A")")" "\"newIndustries\":\[{\"slug\":\"$S-kites\""
check "the editor's view has it"      200 "$(req a GET /admin/records/company/$A)" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "the editor counts it attached" 1 "$(req a GET /admin/records/company/$A | j attached.newIndustries)"
OUT=$(req a GET "/admin/audit?kind=company&record=$A")
check "the audit says before and after" 200 "$OUT" "\"newIndustries\":\[\[\],\[\"$L kites\"\]\]"
LINES=$(sql "SELECT COUNT(*) FROM audit_log WHERE record_id='$A'")
check "the same list again"           200 "$(req a PUT /companies/$A "{\"newIndustries\":[\"$L kites\"]}")" "\"name\":\"$L kites\""
expect "writes no audit line"         "$LINES" "$(sql "SELECT COUNT(*) FROM audit_log WHERE record_id='$A'")"
check "a save that leaves them out"   200 "$(req a PUT /companies/$A '{"description":"Makes kites."}')"
expect "keeps them"                   "$L kites" "$(labels_of $A)"

# --- The list filter, the public read, search --------------------------------
OUT=$(req anon GET "/companies?industry=$S-kites")
expect "the list is narrowed to it"   1 "$(printf '%s' "$OUT" | j total)"
expect "to the company that has it"   "$A" "$(printf '%s' "$OUT" | j 'data[0].id')"
check "and the row carries the label" 200 "$OUT" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "in any letter case"           1 "$(req anon GET "/companies?industry=$(printf '%s' "$S-kites" | tr a-z A-Z)" | j total)"
expect "a slug nobody has lists nothing" 0 "$(req anon GET "/companies?industry=$S-nothing" | j total)"
# A tag's slug is read first: a label could not take one through the write, and one put there by hand changes nothing.
TAGGED=$(req anon GET '/companies?industry=aircraft' | j total)
psql "$DB" -qtAc "WITH made AS (INSERT INTO new_industries (slug, name) VALUES ('aircraft', '$L aircraft') RETURNING id) INSERT INTO company_new_industries (company_id, new_industry_id, position) SELECT '$C', id, 0 FROM made" >/dev/null
expect "a tag's slug is still the tag" "$TAGGED" "$(req anon GET '/companies?industry=aircraft' | j total)"
psql "$DB" -qtAc "DELETE FROM company_new_industries WHERE company_id = '$C'" >/dev/null
expect "and the label went with its link" 0 "$(label_count "$L aircraft")"
expect "the public read counts it"    1 "$(req anon GET /new-industries | j "newIndustries.find((l) => l.slug === '$S-kites').companies")"
OUT=$(req anon GET "/search?q=$(enc "$L kites")&types=industries")
check "search finds the label"        200 "$OUT" "\"id\":\"$S-kites\",\"name\":\"$L kites\",\"type\":\"industries\",\"subtitle\":\"New industry · 1 company\",\"newIndustry\":true"
check "by a part of its name"         200 "$(req anon GET "/search?q=$S&types=industries")" "\"id\":\"$S-kites\""
check "a company's line is its label" 200 "$(req anon GET "/search?q=$(enc "$REC A")&types=companies")" "\"subtitle\":\"$L kites\""

# --- What is refused ----------------------------------------------------------
refused() { # name status body pattern: the refusal names the field, and nothing was written
  check "$1" "$2" "$3" "$4"
  check "$1: names the field" "$2" "$3" '"field":"newIndustries"'
  expect "$1: nothing written" "" "$(labels_of $B)"
}
refused "three labels"                400 "$(req a PUT /companies/$B "{\"newIndustries\":[\"$L one\",\"$L two\",\"$L three\"]}")" 'up to two'
refused "three words"                 400 "$(req a PUT /companies/$B '{"newIndustries":["Three word label"]}')" 'one or two words'
refused "two labels typed as one"     400 "$(req a PUT /companies/$B '{"newIndustries":["Drones, Agriculture"]}')" 'One new industry at a time'
refused "an empty name"               400 "$(req a PUT /companies/$B '{"newIndustries":[" "]}')" 'Enter a name'
refused "not a list"                  400 "$(req a PUT /companies/$B '{"newIndustries":"Drones"}')" 'a list of up to two'
refused "a tag's name"                400 "$(req a PUT /companies/$B '{"newIndustries":["military"]}')" 'Military” is a tag already'
refused "a sub-tag's name"            400 "$(req a PUT /companies/$B '{"newIndustries":["Batteries"]}')" 'is a tag already, under Energy'
refused "a tag's slug"                400 "$(req a PUT /companies/$B '{"newIndustries":["Consumer-goods"]}')" 'is a tag already'
refused "an industry's name"          400 "$(req a PUT /companies/$B '{"newIndustries":["Furniture"]}')" 'is an industry already'
refused "two spellings in one list"   400 "$(req a PUT /companies/$B "{\"newIndustries\":[\"$L kites\",\"$L kite\"]}")" 'read as one new industry'
expect "no refused name became a label" 0 "$(sql "SELECT COUNT(*) FROM new_industries WHERE lower(name) IN ('military','batteries','consumer-goods','furniture','three word label') OR name LIKE '$L one' OR name LIKE '$L two'")"
SERVICE=$(sql "SELECT id FROM companies WHERE service IS NOT NULL ORDER BY name LIMIT 1")
if [ -n "$SERVICE" ]; then
  check "a military service takes none" 400 "$(req a PUT /companies/$SERVICE "{\"newIndustries\":[\"$L kites\"]}")" 'is a military service'
else
  echo "ok    (no military service in this database: skipped)"
fi

# --- A name close to a label that exists --------------------------------------
OUT=$(req a GET "/admin/new-industries/similar?name=$(enc "$L kite")")
check "typing a near name finds the label" 200 "$OUT" "\"slug\":\"$S-kites\",\"name\":\"$L kites\",\"companies\":1,\"near\":true"
expect "and says it could be a new one" "$L kite" "$(printf '%s' "$OUT" | j name)"
expect "the same name in capitals is the label" "$L kites" "$(req a GET "/admin/new-industries/similar?name=$(enc "$(printf '%s' "$L KITES" | tr a-z A-Z)")" | j existing.name)"
check "a tag's name is told why"      200 "$(req a GET '/admin/new-industries/similar?name=Military')" '"problem":"“Military” is a tag already."'
OUT=$(req a PUT /companies/$B "{\"newIndustries\":[\"$L kite\"]}")
refused "a near name stops"           409 "$OUT" "$L kites” is already a new industry"
check "and offers the label it is near" 409 "$OUT" "\"similar\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\",\"companies\":1}\],\"insist\":true"
check "the admin can still insist"    200 "$(req a PUT /companies/$B "{\"newIndustries\":[{\"name\":\"$L kite\",\"new\":true}]}")" "\"newIndustries\":\[{\"slug\":\"$S-kite\",\"name\":\"$L kite\"}\]"
expect "both labels are there"        2 "$(sql "SELECT COUNT(*) FROM new_industries WHERE slug IN ('$S-kites','$S-kite')")"
check "or take the label after all"   200 "$(req a PUT /companies/$B "{\"newIndustries\":[\"$(printf '%s' "$L KITES" | tr a-z A-Z)\"]}")" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "the label nobody carries is gone" 0 "$(label_count "$L kite")"
expect "one label, two companies"     2 "$(req anon GET /new-industries | j "newIndustries.find((l) => l.slug === '$S-kites').companies")"

# --- Two at most, in order ----------------------------------------------------
check "a second label"                200 "$(req a PUT /companies/$A "{\"newIndustries\":[\"$L kites\",\"$L sails\"]}")" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"},{\"slug\":\"$S-sails\",\"name\":\"$L sails\"}\]"
check "the other way round"           200 "$(req a PUT /companies/$A "{\"newIndustries\":[\"$L sails\",\"$L kites\"]}")" "\"newIndustries\":\[{\"slug\":\"$S-sails\",\"name\":\"$L sails\"},{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "is the order kept"            "$L sails | $L kites" "$(labels_of $A)"
check "the audit says the new order"  200 "$(req a GET "/admin/audit?kind=company&record=$A")" "\"newIndustries\":\[\[\"$L kites\",\"$L sails\"\],\[\"$L sails\",\"$L kites\"\]\]"
check "the record reads in order"     200 "$(req anon GET /companies/$A)" "\"newIndustries\":\[{\"slug\":\"$S-sails\",\"name\":\"$L sails\"},{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "the database holds two at most" 1 "$(psql "$DB" -qtAc "INSERT INTO company_new_industries (company_id, new_industry_id, position) SELECT '$A', id, 2 FROM new_industries WHERE slug='$S-sails'" 2>&1 | grep -c 'company_new_industries_position_check\|duplicate key')"
check "the same label twice is one"   200 "$(req a PUT /companies/$C "{\"newIndustries\":[\"$L kites\",\"$L kites\"]}")" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"

# --- Clearing -----------------------------------------------------------------
check "an empty list clears"          200 "$(req a PUT /companies/$C '{"newIndustries":[]}')" '"newIndustries":\[\]'
expect "the company has none"         "" "$(labels_of $C)"
check "the audit says so"             200 "$(req a GET "/admin/audit?kind=company&record=$C")" "\"newIndustries\":\[\[\"$L kites\"\],\[\]\]"
check "taking one of two off"         200 "$(req a PUT /companies/$A "{\"newIndustries\":[\"$L kites\"]}")" "\"newIndustries\":\[{\"slug\":\"$S-kites\",\"name\":\"$L kites\"}\]"
expect "takes the label only it carried" 0 "$(label_count "$L sails")"
expect "and leaves the shared one"    1 "$(label_count "$L kites")"

# --- Delete -------------------------------------------------------------------
DEL=$(req a POST /companies "{\"name\":\"$REC D\"}" | j id)
check "a company with a label of its own" 200 "$(req a PUT /companies/$DEL "{\"newIndustries\":[\"$L boats\",\"$L kites\"]}")" "\"slug\":\"$S-boats\""
check "is deleted"                    200 "$(req a DELETE /companies/$DEL)"
expect "its links go with it"         0 "$(sql "SELECT COUNT(*) FROM company_new_industries WHERE company_id='$DEL'")"
expect "and the label only it carried" 0 "$(label_count "$L boats")"
expect "the shared label stays"       2 "$(req anon GET /new-industries | j "newIndustries.find((l) => l.slug === '$S-kites').companies")"

# --- Merge --------------------------------------------------------------------
# Into a company with none: the kept company takes them, in order.
FROM=$(req a POST /companies "{\"name\":\"$REC E\"}" | j id)
check "a company to merge away"       200 "$(req a PUT /companies/$FROM "{\"newIndustries\":[\"$L wings\",\"$L kites\"]}")"
OUT=$(req a POST /admin/records/company/$FROM/merge "{\"into\":\"$C\"}")
check "merged into one with none"     200 "$OUT"
expect "the kept company takes both"  "$L wings | $L kites" "$(labels_of $C)"
expect "the answer counts them"       2 "$(printf '%s' "$OUT" | j moved.newIndustries)"
check "the audit says so"             200 "$(req a GET "/admin/audit?kind=company&record=$C")" "\"newIndustries\":\[\[\],\[\"$L wings\",\"$L kites\"\]\]"
# Into a company with one: it keeps its own first, takes the one it lacks, and one it already has is not doubled.
FROM=$(req a POST /companies "{\"name\":\"$REC F\"}" | j id)
check "another to merge away"         200 "$(req a PUT /companies/$FROM "{\"newIndustries\":[\"$L kites\",\"$L gliders\"]}")"
check "merged into one with one"      200 "$(req a POST /admin/records/company/$FROM/merge "{\"into\":\"$A\"}")"
expect "its own first, then the new one" "$L kites | $L gliders" "$(labels_of $A)"
# Into a company with two: there is no room, and the audit names what was left.
FROM=$(req a POST /companies "{\"name\":\"$REC G\"}" | j id)
check "a third to merge away"         200 "$(req a PUT /companies/$FROM "{\"newIndustries\":[\"$L rotors\"]}")"
OUT=$(req a POST /admin/records/company/$FROM/merge "{\"into\":\"$A\"}")
check "merged into one with two"      200 "$OUT"
expect "the kept company keeps its two" "$L kites | $L gliders" "$(labels_of $A)"
expect "nothing is counted as moved"  undefined "$(printf '%s' "$OUT" | j moved.newIndustries)"
check "the audit names what had no room" 200 "$(req a GET "/admin/audit?kind=company&record=$A")" "\"newIndustriesLeft\":\[\"$L rotors\"\]"
expect "and the label nobody carries is gone" 0 "$(label_count "$L rotors")"
expect "no link is left to a company that is gone" 0 "$(sql "SELECT COUNT(*) FROM company_new_industries x WHERE NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = x.company_id)")"
expect "no label is left that nobody carries" 0 "$(sql "SELECT COUNT(*) FROM new_industries ni WHERE NOT EXISTS (SELECT 1 FROM company_new_industries x WHERE x.new_industry_id = ni.id)")"

finish
