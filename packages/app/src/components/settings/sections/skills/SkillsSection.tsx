import { useEffect } from "react";

import {
  isSkillEnabled,
  loadSkills,
  resetSkillsEnabled,
  type SkillListing,
  setSkillEnabled,
  useSkills,
} from "../../../../skills/store";

const SOURCE_LABELS: Record<string, string> = {
  project: "This project",
  user: "Your account",
};

function groupByRoot(skills: readonly SkillListing[]): Array<{
  label: string;
  source: string;
  skills: SkillListing[];
}> {
  const groups: Array<{
    label: string;
    source: string;
    skills: SkillListing[];
  }> = [];
  for (const skill of skills) {
    const key = `${skill.source}\u0000${skill.rootLabel}`;
    let group = groups.find(
      (entry) => `${entry.source}\u0000${entry.label}` === key,
    );
    if (!group) {
      group = { label: skill.rootLabel, source: skill.source, skills: [] };
      groups.push(group);
    }
    group.skills.push(skill);
  }
  return groups;
}

/**
 * The Skills tab: the server's read-only discovery, grouped by root, with a
 * per-device enable list. Enabling a skill adds its id to the run request; it
 * never changes anything on disk (task 7.3, design D8).
 */
export function SkillsSection() {
  const { status, error, skills, enabled } = useSkills();

  useEffect(() => {
    void loadSkills();
  }, []);

  const groups = groupByRoot(skills);

  return (
    <div className="ttyd-settings__section" data-testid="settings-skills">
      <header className="ttyd-settings__section-head">
        <div>
          <h3 className="ttyd-settings__section-label">Skills</h3>
          <p className="ttyd-settings__hint">
            Discovered from the project and your account's skill folders. A
            newly started run is told about every enabled skill.
          </p>
        </div>
        <div className="ttyd-settings__actions">
          <button
            type="button"
            className="ttyd-settings__button"
            disabled={enabled.length === 0}
            onClick={() => resetSkillsEnabled()}
          >
            Disable all
          </button>
          <button
            type="button"
            className="ttyd-settings__button"
            onClick={() => {
              void loadSkills();
            }}
          >
            Refresh
          </button>
        </div>
      </header>

      {status === "loading" ? (
        <p className="ttyd-settings__hint">Looking for skills…</p>
      ) : null}

      {status === "error" ? (
        <p className="ttyd-settings__error" role="alert">
          {error}
        </p>
      ) : null}

      {status === "ready" && skills.length === 0 ? (
        <p className="ttyd-settings__hint">
          No skills found. A skill is a folder that directly contains a{" "}
          <code>SKILL.md</code> with frontmatter.
        </p>
      ) : null}

      {groups.map((group) => (
        <div
          className="ttyd-settings__group"
          key={`${group.source}-${group.label}`}
        >
          <h4 className="ttyd-settings__group-label">
            {SOURCE_LABELS[group.source] ?? group.source} · {group.label}
          </h4>
          <ul className="ttyd-settings__list">
            {group.skills.map((skill) => {
              const on = isSkillEnabled(skill.id);
              return (
                <li className="ttyd-settings__item" key={skill.id}>
                  <label className="ttyd-settings__item-main">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(event) =>
                        setSkillEnabled(skill.id, event.target.checked)
                      }
                      aria-label={`Enable ${skill.name}`}
                    />
                    <span className="ttyd-settings__item-text">
                      <span className="ttyd-settings__item-title">
                        {skill.name}
                      </span>
                      {skill.description ? (
                        <span className="ttyd-settings__item-description">
                          {skill.description}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {skills.length > 0 ? (
        <p className="ttyd-settings__hint" data-testid="skills-summary">
          {enabled.length === 0
            ? "No skills are enabled; runs start without a skills index."
            : `${enabled.length} skill${enabled.length === 1 ? "" : "s"} enabled for this device.`}
        </p>
      ) : null}
    </div>
  );
}
