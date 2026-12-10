"use client";

import { Eye, PenLine } from "lucide-react";
import { useRef } from "react";
import { Avatar, PanelHeading, PeoplePanel } from "@/components/sharing/people";
import { Popover } from "@/components/ui";
import type { LivePerson } from "./live";

const STACK_MAX = 4;

function line(person: LivePerson, me: string): string {
  const who = person.accountId === me ? `${person.name} (you)` : person.name;
  return person.editing ? `${who}, drawing` : person.waiting ? `${who}, waiting for a place` : `${who}, watching`;
}

/**
 * Who is on the whiteboard: avatars ringed in each person's cursor colour, drawing first; people watching are
 * faded. Opening it lists everyone and how many of the board's places are taken.
 */
export function BoardPeople({ people, me, limit }: { people: readonly LivePerson[]; me: string; limit: number }) {
  const opener = useRef<HTMLElement | null>(null);
  const others = people.filter((person) => person.accountId !== me);
  if (!others.length) return null;
  const shown = people.slice(0, STACK_MAX);
  const hidden = people.length - shown.length;
  const drawing = people.filter((person) => person.editing).length;
  return (
    <Popover
      align="right"
      width={280}
      trigger={(open, toggle) => (
        <button
          type="button"
          className="wb-people"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`On this whiteboard: ${people.map((person) => line(person, me)).join(", ")}`}
          onClick={(event) => {
            opener.current = event.currentTarget;
            toggle();
          }}
        >
          <span className="wb-people-stack">
            {shown.map((person) => (
              <Avatar key={person.accountId} person={{ name: person.name, initials: person.initials }} color={person.color} size={24} ring dim={!person.editing} title="" />
            ))}
          </span>
          {hidden > 0 ? <span className="wb-people-more">+{hidden}</span> : null}
        </button>
      )}
    >
      {() => (
        <PeoplePanel label="On this whiteboard" opener={opener} focus={null}>
          <PanelHeading label="On this whiteboard" count={people.length} />
          <ul className="wb-people-list">
            {people.map((person) => (
              <li key={person.accountId} className="wb-people-row">
                <Avatar person={{ name: person.name, initials: person.initials }} color={person.color} size={26} ring dim={!person.editing} title="" />
                <span className="wb-people-name">
                  {person.name}
                  {person.accountId === me ? <span className="wb-people-you"> (you)</span> : null}
                </span>
                <span className="wb-people-state" data-state={person.editing ? "drawing" : "watching"}>
                  {person.editing ? <PenLine size={12} aria-hidden /> : <Eye size={12} aria-hidden />}
                  {person.editing ? "Drawing" : person.waiting ? "Waiting" : "Watching"}
                </span>
              </li>
            ))}
          </ul>
          <p className="wb-people-note">
            {drawing} of {limit} drawing places taken.
          </p>
        </PeoplePanel>
      )}
    </Popover>
  );
}
