#!/usr/bin/env bash
# End-to-end check of a company's version of a career: the public reads, the
# writes by one of the company's own people and by an admin (with the admin's
# audit line), every refusal, the roles Your company lists for its own people
# (GET /api/employer), the version following the standard path as it changes,
# a job starting from the version's skills, and merges of skills, careers and
# companies carrying versions with them. Prints one line per check and exits
# non-zero if any fail.
#
# LOCAL ONLY: it creates and deletes users (emails ending @versions.test),
# promotes one to admin with scripts/make-admin.mjs, and adds companies, a
# plant, careers and skills named "E2E Versions <run> ...", all of which, and
# the audit lines they caused, are removed on exit. Never point it at production.
#   API=http://localhost:3000/api DB=postgresql://... bash tests/api/versions.sh
# Needs a running dev API, a database with the skill taxonomy loaded (any
# skill group will do), and psql, curl and node on the PATH.
set -u
. "$(dirname "$0")/lib.sh"
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
D=$(mktemp -d)
RUN=$(date +%s)
CHECK_SHOWS=260
REC="E2E Versions $RUN"

cleanup() {
  psql "$DB" -qtAc "
    DELETE FROM audit_log WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@versions.test') OR record_name LIKE 'E2E Versions %';
    DELETE FROM jobs WHERE created_by IN (SELECT id FROM users WHERE email LIKE '%@versions.test');
    DELETE FROM users WHERE email LIKE '%@versions.test';
    DELETE FROM companies WHERE name LIKE 'E2E Versions %';
    DELETE FROM occupations WHERE title LIKE 'E2E Versions %';
    DELETE FROM record_merges WHERE from_name LIKE 'E2E Versions %';
    DELETE FROM skills WHERE name LIKE 'E2E Versions %';
    DELETE FROM tools WHERE name LIKE 'E2E Versions %';" >/dev/null
}
cleanup
trap 'cleanup; rm -rf "$D"' EXIT
NOBODY=00000000-0000-4000-8000-000000000000
PW='"password":"correct horse"'

# --- What the checks stand on ------------------------------------------------
check "sign-up admin"                              201 "$(req a POST /auth/sign-up "{\"email\":\"admin-$RUN@versions.test\",\"name\":\"Vera Admin\",$PW}")"
check "sign-up member"                             201 "$(req m POST /auth/sign-up "{\"email\":\"member-$RUN@versions.test\",\"name\":\"Mel Member\",$PW,\"purpose\":\"hire\"}")"
check "sign-up member of another company"          201 "$(req o POST /auth/sign-up "{\"email\":\"other-$RUN@versions.test\",\"name\":\"Otto Other\",$PW,\"purpose\":\"hire\"}")"
check "sign-up person"                             201 "$(req p POST /auth/sign-up "{\"email\":\"person-$RUN@versions.test\",\"name\":\"Pat Person\",$PW}")"
DATABASE_URL="$DB" node "$ROOT/scripts/make-admin.mjs" "admin-$RUN@versions.test" >/dev/null 2>&1
expect "make-admin made the admin"                 0 "$?"
uid() { sql "SELECT id FROM users WHERE email='$1-$RUN@versions.test'"; }
AID=$(uid admin); MID=$(uid member)

GRP=$(sql "SELECT slug FROM skill_groups ORDER BY slug LIMIT 1")
skill() { req a POST /skills "{\"name\":\"$REC Skill $1\",\"group\":\"$GRP\",\"level\":${2:-2}}" | j id; }
tool() { req a POST /skills/$1/tools "{\"name\":\"$REC $2\",\"kind\":\"machine\"}" | j id; }
# A tool a version runs, for one skill.
tp() { printf '{"skillId":"%s","toolId":"%s"}' "$1" "$2"; }
career() { req a POST /occupations "{\"title\":\"$REC $1\"}" | j id; }
company() { req a POST /companies "{\"name\":\"$REC $1\"}" | j id; }
path_is() { req a PUT /occupations/$1/path "{\"skills\":[$2],\"replace\":true,\"status\":\"approved\"}" >/dev/null; }
sk() { printf '{"skillId":"%s"}' "$1"; }

# Six skills: 01 to 04 are the standard path, 05 is one a company adds, 06 joins the standard later.
S1=$(skill 01 1); S2=$(skill 02); S3=$(skill 03); S4=$(skill 04); S5=$(skill 05); S6=$(skill 06 3)
M1=$(tool $S1 "Mazak"); M2A=$(tool $S2 "Haas"); M2B=$(tool $S2 "Okuma"); M5=$(tool $S5 "Fanuc"); M6=$(tool $S6 "Siemens")
O=$(career "Operator"); O2=$(career "Technician"); O3=$(career "Specialist")
path_is $O "$(sk $S1),$(sk $S2),$(sk $S3),$(sk $S4)"
path_is $O2 "$(sk $S1),$(sk $S6)"
CA=$(company "Alpha Corp"); CB=$(company "Beta")
FA=$(req a POST /factories "{\"companyId\":\"$CA\",\"name\":\"$REC Plant\",\"state\":\"TX\",\"latitude\":30.27,\"longitude\":-97.74,\"city\":\"Austin\"}" | j id)
check "the member is given access to one company" 201 "$(req a POST /admin/memberships "{\"companyId\":\"$CA\",\"userId\":\"$MID\"}")" '"status":"active"'
check "and the other person to another"            201 "$(req a POST /admin/memberships "{\"companyId\":\"$CB\",\"userId\":\"$(uid other)\"}")" '"status":"active"'
expect "the standard path has four skills"         4 "$(req anon GET /occupations/$O | j skills.length)"

V="/companies/$CA/careers"
names() { j "$1.map((s) => s.name.replace('$REC Skill ', '')).join(',')"; }
runs() { j "skills.flatMap((s) => s.tools.filter((m) => m.runs).map((m) => s.name.replace('$REC Skill ', '') + ':' + m.name.replace('$REC ', ''))).join(',')"; }
stored() { sql "SELECT COALESCE(string_agg(replace(s.name, '$REC Skill ', '') || ':' || x.change, ',' ORDER BY s.name), '') FROM company_career_skills x INNER JOIN company_careers cc ON cc.id = x.company_career_id INNER JOIN skills s ON s.id = x.skill_id WHERE cc.company_id = '$1' AND cc.occupation_id = '$2'"; }
version_lines() { sql "SELECT COUNT(*) FROM audit_log WHERE record_id = '$1' AND action LIKE 'career version%'"; }

# --- Before there is one: the reads, signed out -------------------------------
check "a company with no versions lists none"      200 "$(req anon GET $V)" '"versions":\[\]'
check "a career no company has a version of"       200 "$(req anon GET /occupations/$O/versions)" '"versions":\[\]'
check "the career's own answer says the same"      200 "$(req anon GET /occupations/$O)" '"versions":\[\]'
check "a version that is not there"                404 "$(req anon GET $V/$O)" 'no version of that career'
check "a company that is not there"                404 "$(req anon GET /companies/$NOBODY/careers)" 'Company not found'
check "a slug no company has"                      404 "$(req anon GET /companies/no-such-company-$RUN/careers)"
# A company that has a slug is read by it, as its page is: the same answer as by its id.
psql "$DB" -qtAc "UPDATE companies SET slug = 'e2e-versions-$RUN' WHERE id = '$CA'" >/dev/null
check "a company's versions by its slug"           200 "$(req anon GET /companies/e2e-versions-$RUN/careers)" "\"id\":\"$CA\""
check "by its slug, a version that is not there"   404 "$(req anon GET /companies/e2e-versions-$RUN/careers/$O)" 'no version of that career'
check "something that is neither an id nor a slug" 400 "$(req anon GET '/companies/Not%20A%20Slug!/careers')"
check "a career id that is not one"                400 "$(req anon GET $V/not-an-id)"
check "the reads are not cached"                   200 "$(curl -s -D - -o /dev/null -w '\n%{http_code}' "$API$V" | grep -i '^cache-control\|^[0-9]')" 'no-store'

# Your company, read by the member before any role: the company with its slug and its factory, and no roles.
OUT=$(req m GET /employer)
MINE="companies.find((c) => c.companyId === '$CA')"
check "Your company, as the member reads it"       200 "$OUT" "\"companyId\":\"$CA\""
expect "the company carries its slug and no roles" "e2e-versions-$RUN 0" "$(printf '%s' "$OUT" | j "$MINE.slug + ' ' + o.$MINE.roles.length")"
expect "and its factory, with its open jobs"       "$FA 0" "$(printf '%s' "$OUT" | j "$MINE.factories.map((f) => f.id + ' ' + f.openJobs).join('|')")"
expect "a headcount not known is null, never zero" "null" "$(printf '%s' "$OUT" | j "$MINE.factories[0].workforceSize")"

# --- Adding one: the company's own people, or an admin ------------------------
check "401 add, signed out"                        401 "$(req anon POST $V "{\"occupationId\":\"$O\"}")"
check "403 add, no tie to any company"             403 "$(req p POST $V "{\"occupationId\":\"$O\"}")" "company's own people"
check "403 add, a member of another company"       403 "$(req o POST $V "{\"occupationId\":\"$O\"}")"
check "add needs a career"                         400 "$(req m POST $V '{}')" '"field":"occupationId"'
check "a career that is not there"                 400 "$(req m POST $V "{\"occupationId\":\"$NOBODY\"}")" '"field":"occupationId"'
check "a company that is not there, as an admin"   404 "$(req a POST /companies/$NOBODY/careers "{\"occupationId\":\"$O\"}")"
check "a write does not take a slug"               400 "$(req a POST /companies/some-slug/careers "{\"occupationId\":\"$O\"}")"
expect "nothing was added by any of that"          0 "$(sql "SELECT COUNT(*) FROM company_careers WHERE company_id IN ('$CA', '$CB')")"
OTHERS=$(sql "SELECT COUNT(*) FROM company_careers")
OUT=$(req m POST $V "{\"occupationId\":\"$O\"}")
check "a member adds the company's version"        201 "$OUT" '"origin":"member"'
# A version is a draft, the company's alone, until it is published.
expect "it starts as a draft"                      false "$(printf '%s' "$OUT" | j published)"
check "a draft is not public"                      404 "$(req anon GET $V/$O)"
expect "nor listed"                                0 "$(req anon GET $V | j versions.length)"
check "nor read by someone with no tie"            404 "$(req p GET $V/$O)"
check "the company's people read it"               200 "$(req m GET $V/$O)" '"published":false'
expect "Your company says it is a draft"           false "$(req m GET /employer | j "$MINE.roles[0].published")"
check "published is yes or no"                     400 "$(req m PUT $V/$O '{"published":"yes"}')" '"field":"published"'
check "a member publishes it"                      200 "$(req m PUT $V/$O '{"published":true}')" '"published":true'
check "published, it is public"                    200 "$(req anon GET $V/$O)" '"published":true'
check "taken back, a draft again"                  200 "$(req m PUT $V/$O '{"published":false}')" '"published":false'
check "and not public"                             404 "$(req anon GET $V/$O)"
check "published again"                            200 "$(req m PUT $V/$O '{"published":true}')" '"published":true'
expect "Your company says so"                      true "$(req m GET /employer | j "$MINE.roles[0].published")"
expect "titled with the company as it is said"     "$REC Alpha $REC Operator" "$(printf '%s' "$OUT" | j title)"
expect "it starts as the standard path"            "01,02,03,04|" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
expect "each skill with its place"                 "1 $GRP" "$(printf '%s' "$OUT" | j 'skills[0].level + " " + o.skills[0].group.slug')"
expect "one version by the company's slug is the one by its id" "$(req anon GET $V/$O | j 'title + " " + o.skills.length')" "$(req anon GET /companies/e2e-versions-$RUN/careers/$O | j 'title + " " + o.skills.length')"
expect "and the list by slug has it"               1 "$(req anon GET /companies/e2e-versions-$RUN/careers | j versions.length)"
expect "and its tools, none run yet"               "Haas:false,Okuma:false" "$(printf '%s' "$OUT" | j "skills[1].tools.map((m) => m.name.replace('$REC ', '') + ':' + m.runs).join(',')")"
OUT=$(req m POST $V "{\"occupationId\":\"$O\"}")
check "the same career again"                      409 "$OUT" "\"existing\":{\"companyId\":\"$CA\",\"occupationId\":\"$O\""
expect "a version with no changes is one"          "0 0 0" "$(req anon GET $V | j 'versions.length === 1 && [o.versions[0].added, o.versions[0].leftOut, o.versions[0].tools.length].join(" ")')"
expect "who wrote it is on the version"            "$MID $MID" "$(sql "SELECT created_by || ' ' || updated_by FROM company_careers WHERE company_id='$CA' AND occupation_id='$O'")"
expect "a member's write is not in the audit log"  0 "$(version_lines $CA)"

# --- Changing it ---------------------------------------------------------------
check "401 change, signed out"                     401 "$(req anon PUT $V/$O "{\"leftOut\":[\"$S1\"]}")"
check "403 change, no tie to the company"          403 "$(req p PUT $V/$O "{\"leftOut\":[\"$S1\"]}")"
check "403 change, a member of another company"    403 "$(req o PUT $V/$O "{\"leftOut\":[\"$S1\"]}")"
check "a version that is not there"                404 "$(req m PUT $V/$O2 "{\"leftOut\":[\"$S1\"]}")"
OUT=$(req m PUT $V/$O "{\"leftOut\":[\"$S1\"],\"added\":[\"$S5\"],\"tools\":[$(tp $S2 $M2A),$(tp $S5 $M5)]}")
check "a member leaves one out, adds one, says two tools" 200 "$OUT"
expect "the path is the standard with the changes" "02,03,04,05|01" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
expect "the addition says it is one"               "02:false,03:false,04:false,05:true" "$(printf '%s' "$OUT" | j "skills.map((s) => s.name.replace('$REC Skill ', '') + ':' + s.added).join(',')")"
expect "and the tools it runs"                     "02:Haas,05:Fanuc" "$(printf '%s' "$OUT" | runs)"
OUT=$(req anon GET $V/$O)
check "anyone reads it, signed out"                200 "$OUT" '"jobs":\[\]'
expect "as it was saved"                           "02,03,04,05|01|02:Haas,05:Fanuc" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"
expect "every skill has its place among them all"  "0,1,2,3,4" "$(printf '%s' "$OUT" | j 'skills.concat(o.leftOut).map((s) => s.order).sort().join(",")')"
OUT=$(req anon GET $V)
expect "the company's list says how it differs"    "1 1 Haas,Fanuc" "$(printf '%s' "$OUT" | j "versions[0].added + ' ' + o.versions[0].leftOut + ' ' + o.versions[0].tools.map((t) => t.replace('$REC ', '')).join(',')")"
expect "the career lists the company"              "$CA 1 1" "$(req anon GET /occupations/$O/versions | j 'versions.map((v) => [v.company.id, v.added, v.leftOut].join(" ")).join("|")')"
expect "so does the career's own answer"           "$REC Alpha Corp" "$(req anon GET /occupations/$O | j 'versions[0].company.name')"
expect "and the company's own answer its careers"  "$REC Operator" "$(req anon GET /companies/$CA | j 'versions[0].occupation.title')"
expect "the standard path is as it was"            "01,02,03,04" "$(req anon GET /occupations/$O | names skills)"
expect "an admin's editor counts it for the company, the career and the skill" "1 1 1" "$(req a GET /admin/records/company/$CA | j attached.versions) $(req a GET /admin/records/career/$O | j attached.versions) $(req a GET /admin/records/skill/$S5 | j attached.versions)"
expect "what is stored is the difference, not the path" "01:left_out,05:added" "$(stored $CA $O)"
# Your company lists it as a role: counted against the standard, its skills the version's own, in the version's order.
OUT=$(req m GET /employer)
expect "Your company lists the role by its career"  "$REC Operator" "$(printf '%s' "$OUT" | j "$MINE.roles.map((r) => r.occupation.title).join('|')")"
expect "against the standard: its four, three used, one more" "4 3 1" "$(printf '%s' "$OUT" | j "$MINE.roles.map((r) => [r.standard, r.used, r.own].join(' ')).join('|')")"
expect "its skills are the version's, in its order" "$(req anon GET $V/$O | j 'skills.map((s) => s.id).join(",")')" "$(printf '%s' "$OUT" | j "$MINE.roles[0].skillIds.join(',')")"
expect "a skill left out is not among them"         "false true" "$(printf '%s' "$OUT" | j "$MINE.roles[0].skillIds.includes('$S1') + ' ' + o.$MINE.roles[0].skillIds.includes('$S5')")"
expect "another company's member is shown none of it" "$CB 0" "$(req o GET /employer | j "companies.map((c) => c.companyId + ' ' + c.roles.length).join('|')")"
check "someone with no company has no companies"   200 "$(req p GET /employer)" '"companies":\[\]'
check "signed out, there is nothing to read"       401 "$(req anon GET /employer)"

check "a change that says nothing"                 400 "$(req m PUT $V/$O '{}')" 'Nothing to change'
check "leftOut that is not a list"                 400 "$(req m PUT $V/$O '{"leftOut":"all"}')" '"field":"leftOut"'
check "leftOut that is not ids"                    400 "$(req m PUT $V/$O '{"leftOut":["Welding"]}')" '"field":"leftOut"'
check "only a standard skill can be left out"      400 "$(req m PUT $V/$O "{\"leftOut\":[\"$S6\"]}")" '"field":"leftOut"'
check "not one the version adds"                   400 "$(req m PUT $V/$O "{\"leftOut\":[\"$S5\"]}")" '"field":"leftOut"'
check "added that is not a list"                   400 "$(req m PUT $V/$O "{\"added\":\"$S5\"}")" '"field":"added"'
check "a skill that is not there cannot be added"  400 "$(req m PUT $V/$O "{\"added\":[\"$NOBODY\"]}")" '"field":"added"'
MANY=$(node -e "console.log(JSON.stringify(Array.from({length: 41}, (_, i) => '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'))))")
check "nor 41 at once"                             400 "$(req m PUT $V/$O "{\"added\":$MANY}")" '"field":"added"'
check "tools that are not a list"                  400 "$(req m PUT $V/$O "{\"tools\":\"$M2A\"}")" '"field":"tools"'
check "a tool that is not there"                   400 "$(req m PUT $V/$O "{\"tools\":[$(tp $S2 $NOBODY)]}")" '"field":"tools"'
check "a tool of a skill that is not on the path"  400 "$(req m PUT $V/$O "{\"tools\":[$(tp $S6 $M6)]}")" '"field":"tools"'
check "a tool of a skill that is left out"         400 "$(req m PUT $V/$O "{\"tools\":[$(tp $S1 $M1)]}")" '"field":"tools"'
check "a tool of a skill left out in the same save" 400 "$(req m PUT $V/$O "{\"leftOut\":[\"$S1\",\"$S2\"],\"tools\":[$(tp $S2 $M2A)]}")" '"field":"tools"'
OUT=$(req anon GET $V/$O)
expect "a refused change changed nothing"          "02,03,04,05|01|02:Haas,05:Fanuc" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"

OUT=$(req m PUT $V/$O "{\"tools\":[$(tp $S2 $M2A),$(tp $S2 $M2B),$(tp $S5 $M5)]}")
expect "one list sent leaves the others as they are" "02,03,04,05|01|02:Haas,02:Okuma,05:Fanuc" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"
OUT=$(req m PUT $V/$O "{\"added\":[\"$S5\",\"$S2\"]}")
check "adding a skill the standard has"            200 "$OUT"
expect "stores no addition for it"                 "01:left_out,05:added" "$(stored $CA $O)"
OUT=$(req m PUT $V/$O '{"added":[]}')
expect "a skill that leaves the path takes its tools" "02,03,04|02:Haas,02:Okuma" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | runs)"
expect "in the database too"                       0 "$(sql "SELECT COUNT(*) FROM company_career_tools WHERE skill_id = '$S5'")"
OUT=$(req m PUT $V/$O "{\"leftOut\":[],\"tools\":[$(tp $S1 $M1),$(tp $S2 $M2A)]}")
expect "a skill put back can run its tools"        "01,02,03,04||01:Mazak,02:Haas" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"
OUT=$(req m PUT $V/$O "{\"leftOut\":[\"$S1\"],\"added\":[\"$S5\"],\"tools\":[$(tp $S2 $M2A),$(tp $S2 $M2B),$(tp $S5 $M5)]}")
expect "and the version is set as a whole again"   "02,03,04,05|01|02:Haas,02:Okuma,05:Fanuc" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"
expect "still nothing in the audit log"            0 "$(version_lines $CA)"

# --- An admin writes for a company, and it is on record -------------------------
OUT=$(req a PUT $V/$O "{\"leftOut\":[\"$S1\",\"$S3\"]}")
check "an admin changes a company's version"       200 "$OUT"
expect "the change is the admin's"                 "02,04,05|01,03" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
OUT=$(req a GET "/admin/audit?kind=company&record=$CA")
expect "with its line in the audit log"            "career version changed|$REC Alpha Corp · $REC Operator|Vera Admin" "$(printf '%s' "$OUT" | j 'entries[0].action + "|" + o.entries[0].recordName + "|" + o.entries[0].actorName')"
expect "which says what changed, in words"         "$REC Skill 01>$REC Skill 01,$REC Skill 03" "$(printf '%s' "$OUT" | j 'entries[0].detail.changes.leavesOut.map((l) => l.join(",")).join(">")')"
expect "and only what changed"                     "leavesOut" "$(printf '%s' "$OUT" | j 'entries.slice(0, 1).map((e) => Object.keys(e.detail.changes).join(","))[0]')"
check "the same again"                             200 "$(req a PUT $V/$O "{\"leftOut\":[\"$S1\",\"$S3\"]}")"
expect "writes no second line"                     1 "$(version_lines $CA)"
expect "the version is still the member's, last changed by the admin" "member $AID" "$(sql "SELECT origin || ' ' || updated_by FROM company_careers WHERE company_id='$CA' AND occupation_id='$O'")"
OUT=$(req a POST /companies/$CB/careers "{\"occupationId\":\"$O2\"}")
check "an admin adds a version for a company they are not in" 201 "$OUT" '"origin":"admin"'
expect "and that is on record"                     "career version added" "$(req a GET "/admin/audit?kind=company&record=$CB" | j 'entries[0].action')"
check "an admin's change to it"                    200 "$(req a PUT /companies/$CB/careers/$O2 "{\"leftOut\":[\"$S1\"],\"tools\":[$(tp $S6 $M6)]}")"
check "the admin deletes it"                       200 "$(req a DELETE /companies/$CB/careers/$O2)" '"ok":true'
OUT=$(req a GET "/admin/audit?kind=company&record=$CB")
expect "and the line says what it held"            "career version deleted|$REC Skill 01|$REC Skill 06: $REC Siemens" "$(printf '%s' "$OUT" | j 'entries[0].action + "|" + o.entries[0].detail.leavesOut.join(",") + "|" + o.entries[0].detail.runs.join(",")')"
check "the member of that company adds it again"   201 "$(req o POST /companies/$CB/careers "{\"occupationId\":\"$O2\"}")" '"origin":"member"'
check "and publishes it"                           200 "$(req o PUT /companies/$CB/careers/$O2 '{"published":true}')" '"published":true'

# --- The version follows the standard ---------------------------------------------
# Now: the standard is 01 02 03 04; the version leaves out 01 and 03, adds 05, runs 02:Haas, 02:Okuma, 05:Fanuc.
req a PUT /occupations/$O/path "{\"skills\":[$(sk $S6)]}" >/dev/null
OUT=$(req anon GET $V/$O)
expect "a skill added to the standard is in the version" "02,04,05,06|01,03" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
expect "as a standard skill, not an addition"      false "$(printf '%s' "$OUT" | j "skills.find((s) => s.id === '$S6').added")"
path_is $O "$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S6)"
OUT=$(req anon GET $V/$O)
check "a left-out skill leaves the standard: no error" 200 "$OUT"
expect "and it is gone from the version's changes" "02,04,05,06|03" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
expect "the lists count what applies"              "1 1" "$(req anon GET $V | j 'versions[0].added + " " + o.versions[0].leftOut')"
expect "the change is kept, unread"                "01:left_out,03:left_out,05:added" "$(stored $CA $O)"
path_is $O "$(sk $S1),$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S6)"
expect "and applies again if the standard changes back" "01,03" "$(req anon GET $V/$O | names leftOut)"
path_is $O "$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S6)"
check "the next save of the version"               200 "$(req m PUT $V/$O "{\"leftOut\":[\"$S3\"]}")"
expect "drops the change that no longer applies"   "03:left_out,05:added" "$(stored $CA $O)"
# The standard takes up the skill the version adds.
path_is $O "$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S5),$(sk $S6)"
OUT=$(req anon GET $V/$O)
expect "a skill the standard takes up is no longer an addition" "02,04,05,06|false|0" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | j "skills.find((s) => s.id === '$S5').added")|$(req anon GET $V | j 'versions[0].added')"
expect "and its tools stay"                        "02:Haas,02:Okuma,05:Fanuc" "$(printf '%s' "$OUT" | runs)"
path_is $O "$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S6)"
expect "dropped from the standard again, the company still adds it" true "$(req anon GET $V/$O | j "skills.find((s) => s.id === '$S5').added")"
# A standard path deleted and written again (as a migration might) touches no version.
sql "DELETE FROM occupation_skills WHERE occupation_id = '$O'" >/dev/null
OUT=$(req anon GET $V/$O)
check "a career with no path at all"               200 "$OUT"
expect "leaves the version what it adds"           "05|" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
path_is $O "$(sk $S2),$(sk $S3),$(sk $S4),$(sk $S6)"
OUT=$(req anon GET $V/$O)
expect "the path written again, the version is as it was" "02,04,05,06|03|02:Haas,02:Okuma,05:Fanuc" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)|$(printf '%s' "$OUT" | runs)"

# --- A job starts from the version ---------------------------------------------------
JOB=$(req m POST /jobs "{\"companyId\":\"$CA\",\"factoryId\":\"$FA\",\"occupationId\":\"$O\",\"payMin\":2400,\"payMax\":3000}" | j id)
OUT=$(req anon GET /jobs/$JOB)
check "a job posted without skills"                200 "$OUT" '"hasVersion":true'
expect "takes the version's, Specialization optional"    "02:true,04:true,05:true,06:false" "$(printf '%s' "$OUT" | j "skills.map((s) => s.name.replace('$REC Skill ', '') + ':' + s.required).sort().join(',')")"
expect "the version's page lists the job"          "$JOB" "$(req anon GET $V/$O | j 'jobs.map((job) => job.id).join(",")')"
JOB2=$(req m POST /jobs "{\"companyId\":\"$CA\",\"factoryId\":\"$FA\",\"occupationId\":\"$O2\",\"payMin\":2400,\"payMax\":3000}" | j id)
OUT=$(req anon GET /jobs/$JOB2)
check "a job for a career the company has no version of" 200 "$OUT" '"hasVersion":false'
expect "takes the standard's"                      "01,06" "$(printf '%s' "$OUT" | j "skills.map((s) => s.name.replace('$REC Skill ', '')).sort().join(',')")"

# --- A merge of skills carries a version's changes and tools ---------------------------
# The standard is 02 03 04 06; the version leaves out 03, adds 05 (Fanuc), runs 02:Haas, 02:Okuma.
# 1. The added skill is merged into one that is on no path: the addition and its tool go with it.
S7=$(skill 07)
check "merge the added skill into another"         200 "$(req a POST /admin/records/skill/$S5/merge "{\"into\":\"$S7\"}")"
OUT=$(req anon GET $V/$O)
expect "the version adds the kept skill"           "02,04,07,06|true" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | j "skills.find((s) => s.id === '$S7').added")"
expect "and runs the tool that moved with it"      "02:Haas,02:Okuma,07:Fanuc" "$(printf '%s' "$OUT" | runs)"
# 2. The left-out skill is merged into one that is on no path: the standard takes the kept skill, still left out.
S8=$(skill 08)
check "merge the left-out skill into another"      200 "$(req a POST /admin/records/skill/$S3/merge "{\"into\":\"$S8\"}")"
OUT=$(req anon GET $V/$O)
expect "the kept skill is on the standard"         "02,04,08,06" "$(req anon GET /occupations/$O | names skills)"
expect "and left out of the version"               "02,04,07,06|08" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
# 3. A skill whose tools are run is merged into one that already has one of those tools.
S9=$(skill 09); req a POST /skills/$S9/tools "{\"toolId\":\"$M2A\"}" >/dev/null
check "merge a skill with tools into one that has one of them" 200 "$(req a POST /admin/records/skill/$S2/merge "{\"into\":\"$S9\"}")"
OUT=$(req anon GET $V/$O)
expect "the tools are the kept skill's: its own, and the one that moved" "Haas:true,Okuma:true" "$(printf '%s' "$OUT" | j "skills.find((s) => s.id === '$S9').tools.map((m) => m.name.replace('$REC ', '') + ':' + m.runs).join(',')")"
expect "run under the kept skill's own pair"       1 "$(sql "SELECT COUNT(*) FROM company_career_tools WHERE tool_id = '$M2A' AND skill_id = '$S9'")"
# 4. A skill left out is merged into one the version keeps: the kept skill stays on the path.
S10=$(skill 10)
req a PUT /occupations/$O/path "{\"skills\":[$(sk $S10)]}" >/dev/null
check "leave out one more"                         200 "$(req m PUT $V/$O "{\"leftOut\":[\"$S8\",\"$S10\"]}")"
check "merge it into a skill the version keeps"    200 "$(req a POST /admin/records/skill/$S10/merge "{\"into\":\"$S4\"}")"
OUT=$(req anon GET $V/$O)
expect "the kept skill is still on the version's path" "04,07,09,06|08" "$(printf '%s' "$OUT" | names skills)|$(printf '%s' "$OUT" | names leftOut)"
expect "no change is left for a skill that is gone" "07:added,08:left_out" "$(stored $CA $O)"

# --- A merge of careers, and of companies, carries versions ------------------------------
# Alpha has a version of Operator; Beta has one of Technician. Technician is merged into Operator.
check "Alpha adds its version of the second career" 201 "$(req m POST $V "{\"occupationId\":\"$O2\"}")"
check "merge the second career into the first"     200 "$(req a POST /admin/records/career/$O2/merge "{\"into\":\"$O\"}")"
expect "a version of the merged career is one of the kept career" "$CB" "$(sql "SELECT company_id FROM company_careers WHERE occupation_id = '$O' AND company_id = '$CB'")"
expect "a company with a version of both keeps the kept career's" "1|07:added,08:left_out" "$(sql "SELECT COUNT(*) FROM company_careers WHERE company_id = '$CA'")|$(stored $CA $O)"
expect "the career lists both companies"           2 "$(req anon GET /occupations/$O/versions | j versions.length)"
# Beta also has a version of a third career. Beta is merged into Alpha.
check "Beta adds a version of a third career"      201 "$(req o POST /companies/$CB/careers "{\"occupationId\":\"$O3\"}")"
check "and publishes it"                           200 "$(req o PUT /companies/$CB/careers/$O3 '{"published":true}')" '"published":true'
check "merge the second company into the first"    200 "$(req a POST /admin/records/company/$CB/merge "{\"into\":\"$CA\"}")"
expect "its version of another career came along"  "$REC Operator,$REC Specialist" "$(req anon GET $V | j 'versions.map((v) => v.occupation.title).join(",")')"
expect "the kept company's own version stands"     "07:added,08:left_out" "$(stored $CA $O)"
expect "and nothing is left of the merged company's" "2 0" "$(sql "SELECT (SELECT COUNT(*) FROM company_careers WHERE company_id = '$CA') || ' ' || (SELECT COUNT(*) FROM company_careers WHERE company_id = '$CB')")"

# --- Deleting one ------------------------------------------------------------------------
check "401 delete, signed out"                     401 "$(req anon DELETE $V/$O3)"
check "403 delete, no tie to the company"          403 "$(req p DELETE $V/$O3)"
check "a member deletes a version"                 200 "$(req m DELETE $V/$O3)" "\"title\":\"$REC Alpha $REC Specialist\""
check "it is gone"                                 404 "$(req anon GET $V/$O3)"
check "deleting it again"                          404 "$(req m DELETE $V/$O3)"
expect "the career is still there"                 "$REC Specialist" "$(req anon GET /occupations/$O3 | j title)"
# A skill, a career or a company that is deleted takes what versions say of it.
check "delete a skill the version adds"            200 "$(req a DELETE /skills/$S7)"
expect "the addition goes with it"                 "08:left_out" "$(stored $CA $O)"
check "close the jobs' way: delete them"           200 "$(req m DELETE /jobs/$JOB)"
check "and the other"                              200 "$(req m DELETE /jobs/$JOB2)"
check "delete the career"                          200 "$(req a DELETE /occupations/$O)"
expect "its versions go with it"                   0 "$(sql "SELECT COUNT(*) FROM company_careers WHERE company_id = '$CA'")"

# --- A company's own role: no career behind it, its own people's alone --------------------------
# (Beta was merged into Alpha above, so its member now belongs to Alpha: an outsider here is the person with no tie.)
R="/companies/$CA/roles"
check "401 add an own role, signed out"            401 "$(req anon POST $R '{"title":"Design Architect"}')"
check "403 add, no tie to the company"             403 "$(req p POST $R '{"title":"Design Architect"}')" "own people"
check "a name too short"                           400 "$(req m POST $R '{"title":"x"}')" '"field":"title"'
check "a career's name, in any case, is that career's role" 409 "$(req m POST $R "{\"title\":\"$(printf '%s' "$REC Specialist" | tr 'A-Z' 'a-z')\"}")" "\"id\":\"$O3\""
OUT=$(req m POST $R '{"title":"  Design   Architect "}')
check "a member adds an own role"                  201 "$OUT" '"occupation":null'
expect "named with its spaces closed up"           "Design Architect" "$(printf '%s' "$OUT" | j role.title)"
RID=$(printf '%s' "$OUT" | j role.id)
check "the same name again, in another case"       409 "$(req m POST $R '{"title":"design architect"}')" "\"roleId\":\"$RID\""
check "its skills, as a whole list"                200 "$(req m PUT $R/$RID "{\"skills\":[\"$S1\",\"$S4\"]}")" '"added":true'
expect "every skill on it is the company's own"    "01,04|" "$(req m GET $R/$RID | names skills)|$(req m GET $R/$RID | names leftOut)"
check "a tool of one of its skills"                200 "$(req m PUT $R/$RID "{\"tools\":[$(tp $S1 $M1)]}")"
expect "it runs it"                                "01:Mazak" "$(req m GET $R/$RID | runs)"
check "a tool of a skill not on it"                400 "$(req m PUT $R/$RID "{\"tools\":[$(tp $S6 $M6)]}")" '"field":"tools"'
check "a skill that is not there"                  400 "$(req m PUT $R/$RID "{\"skills\":[\"$NOBODY\"]}")" '"field":"skills"'
check "renamed"                                    200 "$(req m PUT $R/$RID '{"title":"Lead Design Architect"}')" '"title":"Lead Design Architect"'
check "not to a career's name"                     409 "$(req m PUT $R/$RID "{\"title\":\"$REC Specialist\"}")" '"field":"title"'
check "nothing to change"                          400 "$(req m PUT $R/$RID '{"leftOut":[]}')"
check "401 read, signed out"                       401 "$(req anon GET $R/$RID)"
check "403 read, no tie to the company"            403 "$(req p GET $R/$RID)"
check "an own role is no public version"           200 "$(req anon GET $V)" '"versions":\[\]'
expect "Your company lists it, with its skills"    "Lead Design Architect null 2" "$(req m GET /employer | j "$MINE.roles.map((r) => r.title + ' ' + r.occupation + ' ' + r.skillIds.length).join('|')")"
CG=$(company "Gamma")
check "an admin adds an own role at another company" 201 "$(req a POST /companies/$CG/roles '{"title":"Lead Design Architect"}')" '"origin":"admin"'
check "and one of another name"                    201 "$(req a POST /companies/$CG/roles '{"title":"Software Engineer"}')"
expect "an admin's own role is in the audit log"   2 "$(sql "SELECT COUNT(*) FROM audit_log WHERE record_id = '$CG' AND action = 'own role added'")"
check "merge that company into the first"          200 "$(req a POST /admin/records/company/$CG/merge "{\"into\":\"$CA\"}")"
expect "its role of a new name came along; the one of a name the first has went with it" "Lead Design Architect,Software Engineer" "$(sql "SELECT string_agg(title, ',' ORDER BY title) FROM company_careers WHERE company_id = '$CA' AND occupation_id IS NULL")"
check "a member deletes an own role"               200 "$(req m DELETE $R/$RID)" '"title":"Lead Design Architect"'
check "it is gone"                                 404 "$(req m GET $R/$RID)"
check "and the other"                              200 "$(req m DELETE $R/$(sql "SELECT id FROM company_careers WHERE company_id = '$CA' AND title = 'Software Engineer'"))"

# --- Which of its factories have a role, and how many people each needs: the company's alone -----
FB=$(req a POST /factories "{\"companyId\":\"$CA\",\"name\":\"$REC Plant Two\",\"state\":\"TX\",\"latitude\":30.31,\"longitude\":-97.70,\"city\":\"Austin\"}" | j id)
CX=$(company "Delta")
FX=$(req a POST /factories "{\"companyId\":\"$CX\",\"name\":\"$REC Delta Plant\",\"state\":\"TX\",\"latitude\":29.76,\"longitude\":-95.37,\"city\":\"Houston\"}" | j id)
check "a version again, to place at factories"      201 "$(req m POST $V "{\"occupationId\":\"$O3\"}")"
check "its factories, one with how many people"     200 "$(req m PUT $V/$O3 "{\"factories\":[{\"factoryId\":\"$FA\",\"people\":12},{\"factoryId\":\"$FB\",\"people\":null}]}")" '"people":12'
check "another company's factory"                   400 "$(req m PUT $V/$O3 "{\"factories\":[{\"factoryId\":\"$FX\",\"people\":1}]}")" '"field":"factories"'
check "nobody is no number"                         400 "$(req m PUT $V/$O3 "{\"factories\":[{\"factoryId\":\"$FA\",\"people\":0}]}")" '"field":"factories"'
expect "the company's people read them"             "12 null" "$(req m GET $V/$O3 | j "factories.map((f) => String(f.people)).join(' ')")"
expect "nobody else does"                           "undefined undefined" "$(req anon GET $V/$O3 | j factories) $(req p GET $V/$O3 | j factories)"
expect "Your company lists them with the role"      2 "$(req m GET /employer | j "$MINE.roles.find((r) => r.occupation).factories.length")"
OUT=$(req m POST $R '{"title":"Plant Planner"}')
PRID=$(printf '%s' "$OUT" | j role.id)
check "an own role at a factory"                    200 "$(req m PUT $R/$PRID "{\"factories\":[{\"factoryId\":\"$FB\",\"people\":7}]}")" '"people":7'
check "an admin places a role"                      200 "$(req a PUT $R/$PRID "{\"factories\":[{\"factoryId\":\"$FB\",\"people\":8}]}")" '"people":8'
expect "and the change is in the audit log"         1 "$(sql "SELECT COUNT(*) FROM audit_log WHERE record_id = '$CA' AND action = 'own role changed' AND detail::text LIKE '%Plant Two: 8%'")"
# A factory merged into another: a role there is at the one kept, unless it is there already.
check "merge the second factory into the first"     200 "$(req a POST /admin/records/factory/$FB/merge "{\"into\":\"$FA\"}")"
expect "the own role is at the kept factory"        "$FA 8" "$(req m GET $R/$PRID | j "factories.map((f) => f.factoryId + ' ' + f.people).join('|')")"
expect "the version stays as it was at the kept one" "$FA 12" "$(req m GET $V/$O3 | j "factories.map((f) => f.factoryId + ' ' + f.people).join('|')")"
check "the version leaves every factory"            200 "$(req m PUT $V/$O3 '{"factories":[]}')" '"factories":\[\]'
check "the own role goes"                           200 "$(req m DELETE $R/$PRID)"
check "and the version"                             200 "$(req m DELETE $V/$O3)"
expect "no line is left"                            0 "$(sql "SELECT COUNT(*) FROM company_role_factories WHERE factory_id IN ('$FA', '$FX')")"

# --- Talent and Supply: what stands around the company's factories, its own people's alone --------------
# Delta's factory in Houston is about 146 miles from Alpha's in Austin.
sql "UPDATE factories SET primary_naics_description = 'Wood Product Manufacturing', workforce_size = 40 WHERE id = '$FX'" >/dev/null
check "supply needs sign-in"                        401 "$(req anon GET "/employer/supply?company=$CA")"
check "and the company's own people"                403 "$(req p GET "/employer/supply?company=$CA")"
check "and names the company"                       400 "$(req m GET "/employer/supply?company=nobody")" '"field":"company"'
OUT=$(req m GET "/employer/supply?company=$CA&within=200&industries=wood")
check "within 200 miles, the wood factories"        200 "$OUT" '"placed":true'
expect "Delta's is there, with its distance and people" "1 40 true" "$(printf '%s' "$OUT" | j "factories.filter((f) => f.id === '$FX').length + ' ' + o.factories.find((f) => f.id === '$FX').people + ' ' + (o.factories.find((f) => f.id === '$FX').miles > 140 && o.factories.find((f) => f.id === '$FX').miles < 152)")"
expect "and wood is counted among the industries"   true "$(printf '%s' "$OUT" | j "industries.some((i) => i.slug === 'wood' && i.factories >= 1)")"
expect "within 50 miles it is not"                  0 "$(req m GET "/employer/supply?company=$CA&within=50&industries=wood" | j "factories.filter((f) => f.id === '$FX').length")"
expect "a distance that is not offered is 50"       50 "$(req m GET "/employer/supply?company=$CA&within=7" | j within)"
expect "the company's own factories are never listed" 0 "$(req m GET "/employer/supply?company=$CA&within=200&industries=wood" | j "factories.filter((f) => f.company.id === '$CA').length")"
check "talent, for its own people"                  200 "$(req m GET "/employer/talent?company=$CA&within=200")" '"placed":true'
check "and nobody else"                             403 "$(req p GET "/employer/talent?company=$CA")"
check "an admin reads it"                           200 "$(req a GET "/employer/talent?company=$CA")" '"roles":\['

expect "no other company's version was touched"     "$OTHERS" "$(sql "SELECT COUNT(*) FROM company_careers")"
cleanup
expect "nothing of this run is left behind"        '0 0 0 0 0' "$(sql "SELECT (SELECT COUNT(*) FROM users WHERE email LIKE '%@versions.test') || ' ' || (SELECT COUNT(*) FROM companies WHERE name LIKE 'E2E Versions %') || ' ' || (SELECT COUNT(*) FROM occupations WHERE title LIKE 'E2E Versions %') || ' ' || (SELECT COUNT(*) FROM skills WHERE name LIKE 'E2E Versions %') || ' ' || (SELECT COUNT(*) FROM audit_log WHERE record_name LIKE 'E2E Versions %')")"
finish
