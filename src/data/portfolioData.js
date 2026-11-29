export const portfolioData = {
  hero: {
    name: 'JAY PATIL',
    role: 'DSA · AI / ML · WEB DEV',
    cta: 'CLICK TO TRAVEL',
  },

  about: {
    name: 'Jay Patil',
    title: 'Builder. Learner. Tinkerer. · IIT Jodhpur',
    photo: '/images/jay.jpg', // drop your photo in public/images/
    bio: 'I like understanding how things work by building them from first principles: a GPT from scratch, my own BPE tokenizer, a GAN for waveforms. Then I wrap them in backends and UIs people can actually use.',
    quote: "Code like nobody's listening. Ship it louder.",
    moons: [
      { label: 'IIT Jodhpur', detail: 'B.Tech Electronics Engineering' },
      { label: 'DSA & Systems', detail: 'C · C++ · Python' },
      { label: 'AI / ML', detail: 'PyTorch · GANs · NLP' },
      { label: '652+ Contribs', detail: '21+ public repos on GitHub' },
    ],
  },

  constellations: [
    {
      id: 'aiml',
      name: 'AI / ML & Languages',
      color: '#38bdf8',
      skills: [
        {
          name: 'Python',
          weight: 1.75,
          usedIn: 'GPT From Scratch, Sentiment-Predictor, GENESIS',
          projects: [
            { id: 'gpt-from-scratch', title: 'GPT From Scratch' },
            { id: 'sentiment-predictor', title: 'Sentiment-Predictor' },
            { id: 'genesis', title: 'GENESIS' },
          ],
        },
        {
          name: 'PyTorch',
          weight: 1.8,
          usedIn: 'Character-level GPT, BiLSTM Emotion Classifier, Waveform GAN',
          projects: [
            { id: 'gpt-from-scratch', title: 'GPT From Scratch' },
            { id: 'sentiment-predictor', title: 'Sentiment-Predictor' },
            { id: 'genesis', title: 'GENESIS' },
          ],
        },
        {
          name: 'C',
          weight: 1.05,
          usedIn: 'DSA & low-level systems fundamentals',
          projects: [],
        },
        {
          name: 'C++',
          weight: 1.4,
          usedIn: 'DSA, algorithms & systems programming',
          projects: [],
        },
      ],
    },
    {
      id: 'web',
      name: 'Web & Backend',
      color: '#a78bfa',
      skills: [
        {
          name: 'React',
          weight: 1.7,
          usedIn: 'Frontend builds, interactive UIs & 3D Portfolio',
          projects: [{ id: 'cheiron', title: 'CHEIRON' }],
        },
        {
          name: 'Node.js',
          weight: 1.7,
          usedIn: 'BackendBase video platform API & CHEIRON',
          projects: [
            { id: 'backendbase', title: 'BackendBase' },
            { id: 'cheiron', title: 'CHEIRON' },
          ],
        },
        {
          name: 'Express',
          weight: 1.45,
          usedIn: 'Express 5 REST APIs, JWT auth & middleware',
          projects: [{ id: 'backendbase', title: 'BackendBase' }],
        },
        {
          name: 'Git',
          weight: 1.2,
          usedIn: 'Version control across 21+ repositories',
          projects: [
            { id: 'gpt-from-scratch', title: 'GPT From Scratch' },
            { id: 'backendbase', title: 'BackendBase' },
          ],
        },
      ],
    },
    {
      id: 'data-mobile',
      name: 'Databases & Mobile',
      color: '#ff5e1a',
      skills: [
        {
          name: 'MySQL',
          weight: 1.4,
          usedIn: 'Relational schema design & transactional queries',
          projects: [],
        },
        {
          name: 'PostgreSQL',
          weight: 1.55,
          usedIn: 'Relational data modeling & backend storage',
          projects: [],
        },
        {
          name: 'Dart',
          weight: 1.05,
          usedIn: 'My_Notes cross-platform app',
          projects: [{ id: 'my-notes', title: 'My_Notes' }],
        },
        {
          name: 'Flutter',
          weight: 1.25,
          usedIn: 'My_Notes mobile UI & state management',
          projects: [{ id: 'my-notes', title: 'My_Notes' }],
        },
      ],
    },
  ],

  projects: [
    {
      id: 'gpt-from-scratch',
      title: 'GPT From Scratch',
      planetType: 'lava',
      tagline: 'Character-level Generative Pre-Trained Transformer in PyTorch.',
      description:
        'A character-level Generative Pre-Trained Transformer (GPT) built from scratch in PyTorch and trained on the Tiny Shakespeare dataset to generate text.',
      tools: ['PyTorch', 'Python', 'Transformer', 'Jupyter'],
      screenshots: ['/images/projects/gpt.png'],
      github: 'https://github.com/yay1503/Generative_Pre-Trained_Transformer_Model',
      live: null,
    },
    {
      id: 'sentiment-predictor',
      title: 'Sentiment-Predictor',
      planetType: 'ice',
      tagline: 'Multi-label emotion classifier with custom BPE tokenizer & BiLSTM.',
      description:
        'A from-scratch, end-to-end multi-label emotion classifier built with PyTorch. Features a custom Byte-Pair Encoding (BPE) tokenizer and a BiLSTM trained on 211K Reddit comments to detect 28 distinct emotions.',
      tools: ['PyTorch', 'NLP', 'BiLSTM', 'BPE'],
      screenshots: ['/images/projects/sentiment.png'],
      github: 'https://github.com/yay1503/Sentiment-Predictor',
      live: null,
    },
    {
      id: 'genesis',
      title: 'GENESIS',
      planetType: 'ringed',
      tagline: 'GAN-based framework for synthetic waveform generation.',
      description:
        'GENESIS is a GAN-based framework for synthetic waveform generation that learns the temporal and statistical structure of real-world signals and generates novel, realistic waveforms through adversarial training.',
      tools: ['PyTorch', 'GAN', 'Python', 'Jupyter'],
      screenshots: ['/images/projects/genesis.png'],
      github: 'https://github.com/yay1503/GENESIS',
      live: null,
    },
    {
      id: 'backendbase',
      title: 'BackendBase',
      planetType: 'ocean',
      tagline: 'Production-ready Node.js + Express 5 video platform backend.',
      description:
        'Production-ready Node.js + Express 5 backend for a YouTube-like video platform featuring JWT auth, Cloudinary uploads, MongoDB aggregation pipelines, subscriptions, playlists, and likes.',
      tools: ['Node.js', 'Express 5', 'MongoDB', 'JavaScript'],
      screenshots: ['/images/projects/backendbase.png'],
      github: 'https://github.com/yay1503/BackendBase',
      live: null,
    },
    {
      id: 'cheiron',
      title: 'CHEIRON',
      planetType: 'ringed',
      tagline: 'JavaScript web application.',
      description:
        'Full-stack JavaScript project built and maintained on GitHub. (Add a 1-2 line summary of CHEIRON here.)',
      tools: ['JavaScript', 'React', 'Node.js'],
      screenshots: ['/images/projects/cheiron.png'],
      github: 'https://github.com/yay1503/CHEIRON',
      live: null,
    },
    {
      id: 'my-notes',
      title: 'My_Notes',
      planetType: 'ocean',
      tagline: 'Cross-platform notes application built with Dart & Flutter.',
      description:
        'Cross-platform notes app built with Dart and Flutter for fast, structured note-taking on mobile.',
      tools: ['Dart', 'Flutter'],
      screenshots: ['/images/projects/mynotes.png'],
      github: 'https://github.com/yay1503/My_Notes',
      live: null,
    },
  ],

  milestones: [
    {
      date: 'Nov 2026',
      role: 'AI / ML & Systems',
      title: '652+ Contributions & 21+ Repositories',
      achievement: 'Shipped end-to-end PyTorch models, custom tokenizers, and full-stack web apps.',
    },
    {
      date: 'Aug–Oct 2026',
      role: 'Generative AI & NLP',
      title: 'GENESIS & Sentiment-Predictor',
      achievement: 'Built a waveform-generating GAN framework and a 28-emotion BiLSTM classifier with custom BPE.',
    },
    {
      date: 'Jul–Aug 2026',
      role: 'Deep Learning & Backend',
      title: 'GPT From Scratch & BackendBase',
      achievement: 'Implemented a character-level GPT in PyTorch and a production Node.js + Express 5 video API.',
    },
    {
      date: '2026',
      role: 'Foundations & Mobile',
      title: 'DSA, Flutter & IIT Jodhpur',
      achievement: 'Built My_Notes in Dart/Flutter and focused on first-principles DSA in C, C++, and Python.',
    },
  ],

  contact: {
    email: 'jaypranil1503@gmail.com',
    github: 'https://github.com/yay1503',
    linkedin: 'https://linkedin.com/in/your-handle',
    web3formsKey: 'YOUR_WEB3FORMS_ACCESS_KEY', // free key from https://web3forms.com
  },
};