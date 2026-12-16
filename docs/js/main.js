/* ==========================================================================
   Ток и Труба — интерактив лендинга
   ========================================================================== */

(() => {
  'use strict';

  const doc = document;
  const root = doc.documentElement;
  const reduceMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isReducedMotion = () => reduceMotionQuery.matches;
  const scrollBehavior = () => (isReducedMotion() ? 'auto' : 'smooth');

  const $ = (selector, scope = doc) => scope.querySelector(selector);
  const $$ = (selector, scope = doc) => Array.from(scope.querySelectorAll(selector));

  const NUMBER_FORMAT = new Intl.NumberFormat('ru-RU');
  const PHONE_DISPLAY = '+7 (343) 200-00-00';
  const PHONE_HREF = 'tel:+73432000000';
  const IS_GITHUB_PAGES = /\.github\.io$/i.test(window.location.hostname);

  let calcState = null;

  function scrollToElement(element) {
    if (!element) return;
    element.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  }

  function formatNumber(value) {
    return NUMBER_FORMAT.format(Math.round(value));
  }

  function formatDecimal(value, decimals) {
    return new Intl.NumberFormat('ru-RU', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  }

  /* ------------------------------------------------------------------------
     Шапка: фон при прокрутке + активный пункт меню
     ------------------------------------------------------------------------ */

  const header = $('#siteHeader');
  const updateHeader = () => {
    if (header) header.classList.toggle('is-scrolled', window.scrollY > 8);
  };
  updateHeader();
  window.addEventListener('scroll', updateHeader, { passive: true });

  const navLinks = $$('.nav a[href^="#"]');
  if (navLinks.length && 'IntersectionObserver' in window) {
    // Наблюдаем за всеми основными секциями: если текущая секция не представлена
    // в меню (например, «Почему нам доверяют»), активный пункт снимается.
    const navSections = $$('main > section[id]');

    const setCurrentNav = (id) => {
      navLinks.forEach((link) => {
        const isCurrent = link.getAttribute('href') === `#${id}`;
        link.classList.toggle('is-current', isCurrent);
        if (isCurrent) {
          link.setAttribute('aria-current', 'location');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    };

    const navObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setCurrentNav(visible.target.id);
      },
      { rootMargin: '-38% 0px -55% 0px', threshold: 0 }
    );

    navSections.forEach((section) => navObserver.observe(section));
  }

  /* ------------------------------------------------------------------------
     Мобильное меню (dialog)
     ------------------------------------------------------------------------ */

  const mobileMenu = $('#mobileMenu');
  const menuOpen = $('#menuOpen');
  const menuClose = $('#menuClose');

  if (mobileMenu && menuOpen) {
    const supportsDialog = typeof mobileMenu.showModal === 'function';

    const openMenu = () => {
      if (supportsDialog) {
        if (!mobileMenu.open) mobileMenu.showModal();
      } else {
        mobileMenu.setAttribute('open', '');
      }
      root.classList.add('menu-open');
    };

    const closeMenu = () => {
      if (supportsDialog) {
        if (mobileMenu.open) mobileMenu.close();
      } else {
        mobileMenu.removeAttribute('open');
        root.classList.remove('menu-open');
      }
    };

    menuOpen.addEventListener('click', openMenu);
    if (menuClose) menuClose.addEventListener('click', closeMenu);
    mobileMenu.addEventListener('close', () => root.classList.remove('menu-open'));
    mobileMenu.addEventListener('click', (event) => {
      if (event.target === mobileMenu) closeMenu();
    });

    $$('a[href^="#"]', mobileMenu).forEach((link) => {
      link.addEventListener('click', (event) => {
        const targetId = link.getAttribute('href').slice(1);
        const target = doc.getElementById(targetId);
        if (!target) return;

        event.preventDefault();
        closeMenu();
        root.classList.remove('menu-open');

        requestAnimationFrame(() => {
          scrollToElement(target);
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', `#${targetId}`);
          }
        });
      });
    });
  }

  /* ------------------------------------------------------------------------
     Появление блоков при прокрутке
     ------------------------------------------------------------------------ */

  const revealElements = $$('.reveal');
  let observeReveals = () => {};

  if (!isReducedMotion() && 'IntersectionObserver' in window) {
    const revealObserver = new IntersectionObserver(
      (entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );

    observeReveals = (scope = doc) => {
      $$('.reveal:not(.is-visible)', scope).forEach((element) => revealObserver.observe(element));
    };

    observeReveals();
  } else {
    revealElements.forEach((element) => element.classList.add('is-visible'));
  }

  if (typeof reduceMotionQuery.addEventListener === 'function') {
    reduceMotionQuery.addEventListener('change', (event) => {
      if (event.matches) revealElements.forEach((element) => element.classList.add('is-visible'));
    });
  }

  /* ------------------------------------------------------------------------
     Анимация цифр в блоке статистики
     ------------------------------------------------------------------------ */

  const counters = $$('[data-count]');

  const setCounterFinal = (element) => {
    const target = Number(element.dataset.count);
    const decimals = Number(element.dataset.decimals || 0);
    if (Number.isFinite(target)) element.textContent = formatDecimal(target, decimals);
  };

  const animateCounter = (element) => {
    const target = Number(element.dataset.count);
    const decimals = Number(element.dataset.decimals || 0);
    if (!Number.isFinite(target)) return;

    if (isReducedMotion()) {
      element.textContent = formatDecimal(target, decimals);
      return;
    }

    const duration = 1500;
    const startTime = performance.now();

    const tick = (now) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = formatDecimal(target * eased, decimals);
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        element.textContent = formatDecimal(target, decimals);
      }
    };

    requestAnimationFrame(tick);
  };

  if (counters.length) {
    if ('IntersectionObserver' in window && !isReducedMotion()) {
      counters.forEach((element) => {
        const decimals = Number(element.dataset.decimals || 0);
        element.textContent = formatDecimal(0, decimals);
      });

      const counterObserver = new IntersectionObserver(
        (entries, observer) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            animateCounter(entry.target);
            observer.unobserve(entry.target);
          });
        },
        { threshold: 0.5 }
      );

      counters.forEach((element) => counterObserver.observe(element));
    } else {
      counters.forEach(setCounterFinal);
    }
  }

  /* ------------------------------------------------------------------------
     Вкладки услуг
     ------------------------------------------------------------------------ */

  const tabs = $$('[role="tab"]');
  const tabPanels = tabs
    .map((tab) => doc.getElementById(tab.getAttribute('aria-controls')))
    .filter(Boolean);

  function activateTab(tab, focusTab = false) {
    tabs.forEach((item) => {
      const selected = item === tab;
      item.classList.toggle('is-active', selected);
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
    });

    tabPanels.forEach((panel) => {
      const isActive = panel.id === tab.getAttribute('aria-controls');
      panel.classList.toggle('is-active', isActive);
      panel.hidden = !isActive;
      if (isActive) observeReveals(panel);
    });

    if (focusTab) tab.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab));

    tab.addEventListener('keydown', (event) => {
      let nextIndex = null;

      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;

      if (nextIndex === null) return;
      event.preventDefault();
      activateTab(tabs[nextIndex], true);
    });
  });

  /* ------------------------------------------------------------------------
     Калькулятор стоимости
     ------------------------------------------------------------------------ */

  const calcForm = $('#calcForm');

  if (calcForm) {
    const CALC_SERVICES = {
      plumbing: [
        {
          id: 'leak',
          title: 'Устранение протечек и засоров',
          base: 1500,
          unit: ['работа', 'работы', 'работ'],
          max: 5,
        },
        {
          id: 'pipes',
          title: 'Замена и разводка труб',
          base: 3500,
          unit: ['участок', 'участка', 'участков'],
          max: 10,
        },
        {
          id: 'fixtures',
          title: 'Установка сантехники',
          base: 2500,
          unit: ['прибор', 'прибора', 'приборов'],
          max: 10,
        },
        {
          id: 'boiler',
          title: 'Водонагреватели и котлы',
          base: 4000,
          unit: ['прибор', 'прибора', 'приборов'],
          max: 3,
        },
        {
          id: 'heating',
          title: 'Отопление и полотенцесушители',
          base: 3000,
          unit: ['прибор', 'прибора', 'приборов'],
          max: 10,
        },
        {
          id: 'emergency',
          title: 'Аварийный выезд 24/7',
          base: 2000,
          unit: ['выезд', 'выезда', 'выездов'],
          max: 1,
        },
      ],
      electric: [
        {
          id: 'diagnostics',
          title: 'Диагностика и поиск неисправностей',
          base: 1500,
          unit: ['выезд', 'выезда', 'выездов'],
          max: 1,
        },
        {
          id: 'wiring',
          title: 'Замена и разводка проводки',
          base: 4500,
          unit: ['помещение', 'помещения', 'помещений'],
          max: 5,
        },
        {
          id: 'sockets',
          title: 'Розетки, выключатели, свет',
          base: 500,
          unit: ['точка', 'точки', 'точек'],
          max: 30,
        },
        {
          id: 'panel',
          title: 'Сборка и ремонт электрощитов',
          base: 3500,
          unit: ['щит', 'щита', 'щитов'],
          max: 3,
        },
        {
          id: 'appliances',
          title: 'Подключение бытовой техники',
          base: 1800,
          unit: ['прибор', 'прибора', 'приборов'],
          max: 10,
        },
        {
          id: 'turnkey',
          title: 'Электрика под ключ',
          base: 12000,
          unit: ['объект', 'объекта', 'объектов'],
          max: 3,
        },
      ],
    };

    const categoryInputs = $$('input[name="calcCategory"]', calcForm);
    const serviceSelect = $('#calcService');
    const qtyMinus = $('#qtyMinus');
    const qtyPlus = $('#qtyPlus');
    const qtyOutput = $('#calcQty');
    const unitOutput = $('#calcUnit');
    const extraInputs = $$('input[name="calcExtra"]', calcForm);
    const priceOutput = $('#calcPrice');
    const summaryOutput = $('#calcSummary');
    const optionsOutput = $('#calcOptions');
    const calcLive = $('#calcLive');
    const resultCard = $('.calc__result', calcForm.closest('.calc'));

    let quantity = 1;

    const pluralRules = new Intl.PluralRules('ru-RU');

    function plural(count, forms) {
      const rule = pluralRules.select(count);
      if (rule === 'one') return forms[0];
      if (rule === 'few') return forms[1];
      return forms[2];
    }

    function currentCategory() {
      const checked = categoryInputs.find((input) => input.checked);
      return checked ? checked.value : 'plumbing';
    }

    function currentService() {
      const services = CALC_SERVICES[currentCategory()] || [];
      return services.find((service) => service.id === serviceSelect.value) || services[0];
    }

    function fillServiceOptions(category, preferredId) {
      const services = CALC_SERVICES[category] || [];
      const fragment = doc.createDocumentFragment();

      services.forEach((service) => {
        fragment.append(new Option(service.title, service.id));
      });

      serviceSelect.replaceChildren(fragment);

      if (preferredId && services.some((service) => service.id === preferredId)) {
        serviceSelect.value = preferredId;
      } else if (services.length) {
        serviceSelect.value = services[0].id;
      }
    }

    function refreshCalculator() {
      const service = currentService();
      if (!service) return;

      quantity = Math.min(Math.max(quantity, 1), service.max);
      qtyOutput.textContent = String(quantity);
      unitOutput.textContent = plural(quantity, service.unit);
      qtyMinus.disabled = quantity <= 1;
      qtyPlus.disabled = quantity >= service.max;

      const selectedExtras = extraInputs.filter((input) => input.checked);
      const extraRate = selectedExtras.reduce(
        (sum, input) => sum + Number(input.dataset.rate || 0),
        0
      );

      const baseCost = service.base * quantity * (1 + extraRate);
      const low = Math.ceil(baseCost / 100) * 100;
      const high = Math.ceil((baseCost * 1.15) / 100) * 100;
      const priceText = `${formatNumber(low)} – ${formatNumber(high)}`;
      const extrasLabels = selectedExtras.map((input) => input.dataset.label);

      priceOutput.textContent = priceText;
      summaryOutput.textContent = `${service.title} · ${quantity} ${plural(quantity, service.unit)}`;
      optionsOutput.textContent = extrasLabels.length
        ? `С учётом: ${extrasLabels.join(', ')}`
        : 'Без дополнительных опций';

      calcState = {
        category: currentCategory(),
        service: service.id,
        title: service.title,
        quantity,
        unit: plural(quantity, service.unit),
        priceText,
        extras: extrasLabels,
      };

      if (calcLive) {
        calcLive.textContent = `Предварительная стоимость: от ${formatNumber(low)} до ${formatNumber(high)} рублей. ${service.title}, ${quantity} ${plural(quantity, service.unit)}.`;
      }
    }

    function selectCategory(category, preferredId) {
      if (!CALC_SERVICES[category]) return;

      categoryInputs.forEach((input) => {
        input.checked = input.value === category;
      });

      fillServiceOptions(category, preferredId);
      quantity = 1;
      refreshCalculator();
    }

    categoryInputs.forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) selectCategory(input.value);
      });
    });

    serviceSelect.addEventListener('change', () => {
      quantity = 1;
      refreshCalculator();
    });

    qtyMinus.addEventListener('click', () => {
      quantity -= 1;
      refreshCalculator();
    });

    qtyPlus.addEventListener('click', () => {
      quantity += 1;
      refreshCalculator();
    });

    extraInputs.forEach((input) => input.addEventListener('change', refreshCalculator));
    calcForm.addEventListener('submit', (event) => event.preventDefault());

    fillServiceOptions('plumbing', 'leak');
    refreshCalculator();

    $$('[data-pick]').forEach((button) => {
      button.addEventListener('click', () => {
        selectCategory(button.dataset.category, button.dataset.service);
        if (resultCard) {
          resultCard.classList.remove('is-flash');
          void resultCard.offsetWidth;
          resultCard.classList.add('is-flash');
        }
        scrollToElement($('#calculator'));
      });
    });
  }

  /* ------------------------------------------------------------------------
     FAQ: открыт только один вопрос
     ------------------------------------------------------------------------ */

  const faqItems = $$('.faq-item');
  faqItems.forEach((item) => {
    item.addEventListener('toggle', () => {
      if (!item.open) return;
      faqItems.forEach((other) => {
        if (other !== item && other.open) other.open = false;
      });
    });
  });

  /* ------------------------------------------------------------------------
     Перенос расчёта в форму заявки
     ------------------------------------------------------------------------ */

  function applyCalcToLeadForm() {
    const form = $('#leadForm');
    if (!form || !calcState) return;

    const serviceSelect = $('#service', form);
    const comment = $('#comment', form);
    const details = $('#leadDetails', form);

    if (serviceSelect) serviceSelect.value = calcState.service;

    const summary = `Расчёт с сайта: ${calcState.title}, ${calcState.quantity} ${calcState.unit} — ${calcState.priceText} ₽.${
      calcState.extras.length ? ` Опции: ${calcState.extras.join(', ')}.` : ''
    }`;

    if (details) details.value = summary;

    if (comment && (!comment.value.trim() || comment.value.startsWith('Расчёт с сайта:'))) {
      comment.value = summary;
    }
  }

  const calcRequest = $('#calcRequest');
  if (calcRequest) {
    calcRequest.addEventListener('click', (event) => {
      event.preventDefault();
      applyCalcToLeadForm();

      const contact = $('#contact');
      scrollToElement(contact);

      const formWrap = $('.contact__form-wrap');
      if (formWrap) {
        formWrap.classList.remove('is-highlighted');
        void formWrap.offsetWidth;
        formWrap.classList.add('is-highlighted');
      }
    });
  }

  /* ------------------------------------------------------------------------
     Форма заявки
     ------------------------------------------------------------------------ */

  const leadForm = $('#leadForm');
  const githubPagesNotice = $('#githubPagesNotice');

  if (IS_GITHUB_PAGES && githubPagesNotice) {
    githubPagesNotice.hidden = false;
  }

  if (leadForm) {
    const nameInput = $('#name', leadForm);
    const phoneInput = $('#phone', leadForm);
    const serviceSelect = $('#service', leadForm);
    const commentInput = $('#comment', leadForm);
    const companyInput = $('#company', leadForm);
    const detailsInput = $('#leadDetails', leadForm);
    const consentInput = $('#consent', leadForm);
    const consentWrap = $('.consent', leadForm);

    const nameField = $('#nameField');
    const phoneField = $('#phoneField');
    const nameError = $('#nameError');
    const phoneError = $('#phoneError');
    const consentError = $('#consentError');

    const submitBtn = $('#submitBtn');
    const submitLabel = submitBtn ? $('.btn__label', submitBtn) : null;
    const formAlert = $('#formAlert');
    const formSuccess = $('#formSuccess');
    const requestId = $('#requestId');
    const newLeadBtn = $('#newLeadBtn');

    let submitting = false;

    const setFieldError = (field, input, errorElement, message) => {
      if (field) field.classList.toggle('has-error', Boolean(message));
      if (input) input.setAttribute('aria-invalid', message ? 'true' : 'false');
      if (errorElement) {
        errorElement.textContent = message || '';
        errorElement.hidden = !message;
      }
    };

    const validateName = () => {
      const value = nameInput.value.trim();
      let message = '';

      if (!value) message = 'Укажите имя — как к вам обращаться.';
      else if (value.length < 2) message = 'Имя должно быть не короче 2 букв.';
      else if (value.length > 80) message = 'Имя слишком длинное.';

      setFieldError(nameField, nameInput, nameError, message);
      return !message;
    };

    const validatePhone = () => {
      const digits = phoneInput.value.replace(/\D/g, '');
      const valid = digits.length === 11 && digits.startsWith('7');
      setFieldError(
        phoneField,
        phoneInput,
        phoneError,
        valid ? '' : 'Введите телефон в формате +7 (___) ___-__-__.'
      );
      return valid;
    };

    const validateConsent = () => {
      const valid = consentInput.checked;
      if (consentWrap) consentWrap.classList.toggle('has-error', !valid);
      consentInput.setAttribute('aria-invalid', String(!valid));
      if (consentError) {
        consentError.textContent = valid ? '' : 'Нужно согласие на обработку персональных данных.';
        consentError.hidden = valid;
      }
      return valid;
    };

    const clearErrors = () => {
      setFieldError(nameField, nameInput, nameError, '');
      setFieldError(phoneField, phoneInput, phoneError, '');
      if (consentWrap) consentWrap.classList.remove('has-error');
      consentInput.setAttribute('aria-invalid', 'false');
      if (consentError) {
        consentError.textContent = '';
        consentError.hidden = true;
      }
      if (formAlert) formAlert.hidden = true;
    };

    const showFormAlert = (message, withPhone = true) => {
      if (!formAlert) return;
      formAlert.replaceChildren();

      if (withPhone) {
        formAlert.append(doc.createTextNode(`${message} `));
        const link = doc.createElement('a');
        link.href = PHONE_HREF;
        link.textContent = PHONE_DISPLAY;
        formAlert.append(link, doc.createTextNode('.'));
      } else {
        formAlert.append(doc.createTextNode(message));
      }

      formAlert.hidden = false;
    };

    const formatPhoneInput = (value) => {
      let digits = value.replace(/\D/g, '');
      if (!digits) return '';

      if (digits.startsWith('8')) digits = `7${digits.slice(1)}`;
      if (!digits.startsWith('7')) digits = `7${digits}`;
      digits = digits.slice(0, 11);

      let result = '+7';
      if (digits.length > 1) result += ` (${digits.slice(1, 4)}`;
      if (digits.length >= 5) result += `) ${digits.slice(4, 7)}`;
      if (digits.length >= 8) result += `-${digits.slice(7, 9)}`;
      if (digits.length >= 10) result += `-${digits.slice(9, 11)}`;
      return result;
    };

    const setSubmitting = (state) => {
      submitting = state;
      if (!submitBtn) return;
      submitBtn.disabled = state;
      submitBtn.classList.toggle('is-loading', state);
      submitBtn.setAttribute('aria-busy', String(state));
      if (submitLabel) submitLabel.textContent = state ? 'Отправляем…' : 'Отправить заявку';
    };

    nameInput.addEventListener('input', () => {
      if (nameField && nameField.classList.contains('has-error')) {
        setFieldError(nameField, nameInput, nameError, '');
      }
    });

    nameInput.addEventListener('blur', () => {
      if (nameInput.value.trim()) validateName();
    });

    phoneInput.addEventListener('focus', () => {
      if (!phoneInput.value.trim()) phoneInput.value = '+7 (';
    });

    phoneInput.addEventListener('input', () => {
      phoneInput.value = formatPhoneInput(phoneInput.value);
      if (phoneField && phoneField.classList.contains('has-error')) {
        setFieldError(phoneField, phoneInput, phoneError, '');
      }
    });

    phoneInput.addEventListener('blur', () => {
      const digits = phoneInput.value.replace(/\D/g, '');
      if (!digits || digits === '7') {
        phoneInput.value = '';
        return;
      }
      phoneInput.value = formatPhoneInput(phoneInput.value);
      validatePhone();
    });

    consentInput.addEventListener('change', () => {
      if (consentInput.checked) validateConsent();
    });

    leadForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submitting) return;

      if (formAlert) formAlert.hidden = true;

      const nameValid = validateName();
      const phoneValid = validatePhone();
      const consentValid = validateConsent();

      if (!nameValid) {
        nameInput.focus();
        return;
      }
      if (!phoneValid) {
        phoneInput.focus();
        return;
      }
      if (!consentValid) {
        consentInput.focus();
        return;
      }

      // На GitHub Pages нет Node-сервера и эндпоинта /api/lead,
      // поэтому вместо ошибки сети честно показываем демо-предупреждение.
      if (IS_GITHUB_PAGES) {
        showFormAlert(
          'Это демо-версия на GitHub Pages: форма не отправляет заявки. Для приёма заявок запустите сайт на Node-сервере — инструкция в README репозитория.',
          false
        );
        return;
      }

      const payload = {
        name: nameInput.value.trim(),
        phone: phoneInput.value.trim(),
        service: serviceSelect ? serviceSelect.value : 'consultation',
        comment: commentInput ? commentInput.value.trim() : '',
        details: detailsInput ? detailsInput.value.trim() : '',
        consent: consentInput.checked,
        company: companyInput ? companyInput.value : '',
        source: 'Сайт Ток и Труба',
      };

      setSubmitting(true);

      try {
        const response = await fetch('/api/lead', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        });

        let data = {};
        try {
          data = await response.json();
        } catch (error) {
          data = {};
        }

        if (!response.ok || !data.ok) {
          const error = new Error(data.error || 'Lead request failed');
          error.status = response.status;
          throw error;
        }

        if (requestId) requestId.textContent = data.id || '—';
        if (formSuccess) {
          leadForm.hidden = true;
          formSuccess.hidden = false;
          formSuccess.focus({ preventScroll: true });
        }

        leadForm.reset();
        if (detailsInput) detailsInput.value = '';
        clearErrors();
      } catch (error) {
        console.error('Не удалось отправить заявку:', error);
        if (error && error.status === 429) {
          showFormAlert('Слишком много заявок подряд. Попробуйте через несколько минут или позвоните нам:');
        } else {
          showFormAlert('Не получилось отправить заявку. Проверьте соединение или позвоните нам:');
        }
      } finally {
        setSubmitting(false);
      }
    });

    if (newLeadBtn) {
      newLeadBtn.addEventListener('click', () => {
        if (formSuccess) formSuccess.hidden = true;
        leadForm.hidden = false;
        leadForm.reset();
        clearErrors();
        if (detailsInput) detailsInput.value = '';
        nameInput.focus();
      });
    }
  }
})();
