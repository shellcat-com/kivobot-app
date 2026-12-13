// Contacts: finds people whose name, nickname, or company contains the query. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Contacts = Application("Contacts");
  const found = Contacts.people.whose({
    _or: [
      { name: { _contains: input.query } },
      { nickname: { _contains: input.query } },
      { organization: { _contains: input.query } },
    ],
  });
  const total = found.length;
  const people = [];
  for (let i = 0; i < total && people.length < input.limit; i++) {
    const person = found[i];
    const entries = (collection) => {
      const labels = attempt(() => collection.label(), []);
      const values = attempt(() => collection.value(), []);
      return values.map((value, j) => ({ label: cleanLabel(labels[j]), value: text(value) }));
    };
    people.push({
      name: text(person.name()),
      organization: orNull(attempt(() => person.organization(), null)),
      jobTitle: orNull(attempt(() => person.jobTitle(), null)),
      phones: entries(person.phones),
      emails: entries(person.emails),
      addresses: attempt(() => person.addresses.formattedAddress(), []).map((a) => text(a)),
      birthday: iso(attempt(() => person.birthDate(), null)),
    });
  }
  return { people, more: total > people.length };
}

/** Contacts stores built-in labels as `_$!<Mobile>!$_`. */
function cleanLabel(label) {
  return text(label).replace(/^_\$!<(.*)>!\$_$/, "$1");
}
