// Little by Little stores habits and check-offs in this browser.
(function () {
  const storageKey = "little-by-little-habits-v1";
  const today = dateKey(new Date());
  let selectedDate = today;

  const elements = {
    dateStamp: document.querySelector("[data-date-stamp]"),
    todayStamp: document.querySelector("[data-today-stamp]"),
    dayStrip: document.querySelector("#day-strip"),
    dayHeading: document.querySelector("#day-heading"),
    habitList: document.querySelector("#habit-list"),
    progressTitle: document.querySelector("#progress-title"),
    progressMessage: document.querySelector("#progress-message"),
    progressCount: document.querySelector("#progress-count"),
    progressBar: document.querySelector("#progress-bar"),
    progressFill: document.querySelector("#progress-fill"),
    previousWeek: document.querySelector("#previous-week"),
    goToday: document.querySelector("#go-today"),
    addForm: document.querySelector("#add-form"),
    habitName: document.querySelector("#habit-name"),
    habitEmoji: document.querySelector("#habit-emoji"),
    formMessage: document.querySelector("#form-message")
  };

  if (!elements.habitList || !elements.addForm) return;

  let habits = loadHabits();

  function dateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function dateFromKey(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day, 12);
  }

  function shiftDate(key, amount) {
    const date = dateFromKey(key);
    date.setDate(date.getDate() + amount);
    return dateKey(date);
  }

  function formatDate(key, options) {
    return new Intl.DateTimeFormat(undefined, options).format(dateFromKey(key));
  }

  function makeId() {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function seedHabits() {
    const seeded = [
      { id: makeId(), name: "Drink a glass of water", emoji: "💧", completions: [] },
      { id: makeId(), name: "Read a few pages", emoji: "📖", completions: [] },
      { id: makeId(), name: "Get outside for a walk", emoji: "☀️", completions: [] }
    ];

    // A few past ticks make the streaks useful from the first visit.
    for (let daysAgo = 0; daysAgo < 6; daysAgo += 1) {
      seeded[0].completions.push(shiftDate(today, -daysAgo));
    }
    for (let daysAgo = 1; daysAgo < 4; daysAgo += 1) {
      seeded[1].completions.push(shiftDate(today, -daysAgo));
    }
    for (let daysAgo = 0; daysAgo < 3; daysAgo += 1) {
      seeded[2].completions.push(shiftDate(today, -daysAgo));
    }

    return seeded;
  }

  function loadHabits() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (error) {
      console.warn("Could not read saved habits.", error);
    }

    const starterHabits = seedHabits();
    saveHabits(starterHabits);
    return starterHabits;
  }

  function saveHabits(updatedHabits) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(updatedHabits));
    } catch (error) {
      console.warn("Could not save habits.", error);
      if (elements.formMessage) {
        elements.formMessage.textContent = "Saving is unavailable in this browser session.";
      }
    }
  }

  function isComplete(habit, key) {
    return Array.isArray(habit.completions) && habit.completions.includes(key);
  }

  function getStreak(habit, key) {
    let startKey = key;

    // An unfinished today can still keep yesterday's streak alive.
    if (key === today && !isComplete(habit, key)) {
      startKey = shiftDate(key, -1);
    } else if (!isComplete(habit, key)) {
      return 0;
    }

    let streak = 0;
    let cursor = startKey;

    while (isComplete(habit, cursor)) {
      streak += 1;
      cursor = shiftDate(cursor, -1);
    }

    return streak;
  }

  function renderStamps() {
    if (elements.dateStamp) {
      elements.dateStamp.textContent = formatDate(today, {
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric"
      });
    }

    if (elements.todayStamp) {
      elements.todayStamp.textContent = formatDate(today, {
        weekday: "long",
        day: "numeric",
        month: "long"
      });
    }
  }

  function renderDayStrip() {
    elements.dayStrip.replaceChildren();

    for (let daysAgo = 6; daysAgo >= 0; daysAgo -= 1) {
      const key = shiftDate(selectedDate, -daysAgo);
      const button = document.createElement("button");
      const weekday = formatDate(key, { weekday: "short" });
      const dayNumber = formatDate(key, { day: "numeric" });

      button.type = "button";
      button.className = "day-button";
      button.setAttribute("aria-label", formatDate(key, {
        weekday: "long",
        month: "long",
        day: "numeric"
      }));

      const isSelected = key === selectedDate;
      button.setAttribute("aria-pressed", String(isSelected));

      if (isSelected) button.classList.add("is-selected");
      if (key === today) button.classList.add("is-today");

      const dayLabel = document.createElement("span");
      dayLabel.textContent = weekday;

      const dateLabel = document.createElement("strong");
      dateLabel.textContent = dayNumber;

      button.append(dayLabel, dateLabel);
      button.addEventListener("click", function () {
        selectedDate = key;
        render();
      });
      elements.dayStrip.append(button);
    }

    elements.dayHeading.textContent = selectedDate === today
      ? "Your day"
      : formatDate(selectedDate, { weekday: "long", month: "short", day: "numeric" });
  }

  function renderProgress() {
    const completed = habits.filter((habit) => isComplete(habit, selectedDate)).length;
    const total = habits.length;
    const percent = total ? Math.round((completed / total) * 100) : 0;

    elements.progressCount.textContent = `${completed}/${total}`;
    elements.progressBar.setAttribute("aria-valuemax", String(total));
    elements.progressBar.setAttribute("aria-valuenow", String(completed));
    elements.progressFill.style.width = `${percent}%`;

    if (total === 0) {
      elements.progressTitle.textContent = "Room to begin";
      elements.progressMessage.textContent = "Add a small habit below to get started.";
    } else if (completed === total) {
      elements.progressTitle.textContent = "Lovely work!";
      elements.progressMessage.textContent = "You showed up for every habit today.";
    } else if (completed > 0) {
      elements.progressTitle.textContent = "Nice going!";
      elements.progressMessage.textContent = "A little progress is still progress.";
    } else {
      elements.progressTitle.textContent = "A fresh start";
      elements.progressMessage.textContent = "Choose a habit and make today count.";
    }
  }

  function makeCheckIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M5 12.5l4.2 4.2L19 7");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2.5");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");

    svg.append(path);
    return svg;
  }

  function toggleHabit(habit) {
    if (!Array.isArray(habit.completions)) habit.completions = [];

    if (isComplete(habit, selectedDate)) {
      habit.completions = habit.completions.filter((key) => key !== selectedDate);
    } else {
      habit.completions.push(selectedDate);
    }

    saveHabits(habits);
    render();
  }

  function removeHabit(habit) {
    habits = habits.filter((item) => item.id !== habit.id);
    saveHabits(habits);
    render();
  }

  function renderHabits() {
    elements.habitList.replaceChildren();

    if (habits.length === 0) {
      const emptyState = document.createElement("div");
      emptyState.className = "empty-state";

      const icon = document.createElement("span");
      icon.className = "empty-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "🌱";

      const title = document.createElement("h3");
      title.textContent = "Your list is ready to grow";

      const message = document.createElement("p");
      message.textContent = "Add one tiny habit below. You can always build from there.";

      emptyState.append(icon, title, message);
      elements.habitList.append(emptyState);
      return;
    }

    habits.forEach((habit) => {
      const done = isComplete(habit, selectedDate);
      const row = document.createElement("article");
      row.className = `habit-row hh-sketch${done ? " is-done" : ""}`;

      const checkButton = document.createElement("button");
      checkButton.type = "button";
      checkButton.className = "habit-check";
      checkButton.setAttribute("aria-label", `${done ? "Mark incomplete" : "Mark complete"}: ${habit.name}`);
      checkButton.setAttribute("aria-pressed", String(done));
      if (done) checkButton.append(makeCheckIcon());
      checkButton.addEventListener("click", () => toggleHabit(habit));

      const emoji = document.createElement("span");
      emoji.className = "habit-emoji";
      emoji.setAttribute("aria-hidden", "true");
      emoji.textContent = habit.emoji || "🌱";

      const name = document.createElement("div");
      name.className = "habit-name";
      name.append(document.createTextNode(habit.name));

      const nameHint = document.createElement("small");
      nameHint.textContent = done ? "Done for the day" : "A small step counts";
      name.append(nameHint);

      const streak = document.createElement("span");
      streak.className = "streak-badge";
      const streakCount = getStreak(habit, selectedDate);
      streak.textContent = `🔥 ${streakCount} day${streakCount === 1 ? "" : "s"}`;
      streak.setAttribute("aria-label", `${streakCount} day streak`);

      const removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "remove-button";
      removeButton.textContent = "×";
      removeButton.setAttribute("aria-label", `Remove ${habit.name}`);
      removeButton.addEventListener("click", () => removeHabit(habit));

      row.append(checkButton, emoji, name, streak, removeButton);
      elements.habitList.append(row);
    });
  }

  function render() {
    renderDayStrip();
    renderProgress();
    renderHabits();
  }

  if (elements.previousWeek) {
    elements.previousWeek.addEventListener("click", function () {
      selectedDate = shiftDate(selectedDate, -7);
      render();
    });
  }

  if (elements.goToday) {
    elements.goToday.addEventListener("click", function () {
      selectedDate = today;
      render();
    });
  }

  elements.addForm.addEventListener("submit", function (event) {
    event.preventDefault();

    const name = elements.habitName.value.trim();
    const emoji = elements.habitEmoji.value.trim() || "🌱";

    if (!name) {
      elements.formMessage.textContent = "Give your new habit a name first.";
      elements.habitName.focus();
      return;
    }

    habits.push({
      id: makeId(),
      name,
      emoji,
      completions: []
    });

    saveHabits(habits);
    elements.addForm.reset();
    elements.habitEmoji.value = "🌱";
    elements.formMessage.textContent = `Added "${name}". Your next small step starts today.`;
    render();
    elements.habitName.focus();
  });

  renderStamps();
  render();
})();