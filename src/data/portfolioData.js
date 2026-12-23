import githubActivity from './githubActivity.json'

const FALLBACK_YEARLY_COMMITS = 870
const liveContributions =
  typeof githubActivity?.totalContributions === 'number' &&
  githubActivity.totalContributions > 0
    ? githubActivity.totalContributions
    : FALLBACK_YEARLY_COMMITS

const githubStats = {
  yearlyCommits: liveContributions,
  publicRepos: 21,
  shortLabel: `${liveContributions} Contribs`,
  yearlySummary: `${liveContributions} yearly contributions`,
}

export const portfolioData = {
  githubStats,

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
      { label: githubStats.shortLabel, detail: `${githubStats.publicRepos}+ public repos on GitHub` },
    ],
  },

  skillsOrrery: {
    languages: [
      {
        id: 'python',
        name: 'Python',
        connectsTo: ['pytorch', 'scikit-learn', 'huggingface'],
        projects: ['gpt-from-scratch', 'sentiment-predictor', 'genesis'],
        detail: 'Primary language for PyTorch transformers, custom BPE tokenizers, waveform GANs, and ML pipelines.',
      },
      {
        id: 'js-ts',
        name: 'JS / TS',
        connectsTo: ['react', 'tailwind', 'nodejs', 'express', 'mongodb', 'firebase'],
        projects: ['backendbase', 'cheiron'],
        detail: 'Builds interactive React/R3F frontends, Express REST APIs, and full-stack web apps.',
      },
      {
        id: 'cpp',
        name: 'C++',
        connectsTo: [],
        projects: [],
        detail: 'Systems programming, competitive DSA, AST parsers, and performance-critical tooling.',
      },
      {
        id: 'c',
        name: 'C',
        connectsTo: [],
        projects: [],
        detail: 'Low-level memory management, pointers, data structures, and systems fundamentals.',
      },
      {
        id: 'dart',
        name: 'Dart',
        connectsTo: ['flutter', 'firebase'],
        projects: ['my-notes'],
        detail: 'Powers cross-platform state management and structured mobile UI logic in Flutter.',
      },
      {
        id: 'sql',
        name: 'SQL',
        connectsTo: ['postgresql', 'mysql', 'neon'],
        projects: [],
        detail: 'Relational schema design, indexing, joins, and transactional query modeling.',
      },
      {
        id: 'rust',
        name: 'Rust',
        connectsTo: [],
        projects: [],
        detail: 'Explored for memory-safe systems automation and high-performance CLI tooling.',
      },
    ],
    sectors: [
      {
        id: 'frontend',
        label: 'FRONTEND',
        quadrant: 'NW',
        accent: '#5CC8FF',
        nodes: [
          {
            id: 'react',
            name: 'React',
            languages: ['js-ts'],
            projects: ['cheiron'],
            detail: 'Component-driven UIs, state orchestration, and interactive 3D React Three Fiber experiences.',
          },
          {
            id: 'tailwind',
            name: 'Tailwind CSS',
            languages: ['js-ts'],
            projects: [],
            detail: 'Utility-first responsive HUDs, glass overlays, and crisp editorial dark-mode interfaces.',
          },
          {
            id: 'flutter',
            name: 'Flutter',
            languages: ['dart'],
            projects: ['my-notes'],
            detail: 'Cross-platform mobile app UI, navigation, and structured note workflows in My_Notes.',
          },
        ],
      },
      {
        id: 'backend',
        label: 'BACKEND',
        quadrant: 'NE',
        accent: '#9B8CFF',
        nodes: [
          {
            id: 'nodejs',
            name: 'Node.js',
            languages: ['js-ts'],
            projects: ['backendbase', 'cheiron'],
            detail: 'Event-driven API servers, media upload pipelines, and auth services.',
          },
          {
            id: 'express',
            name: 'Express',
            languages: ['js-ts'],
            projects: ['backendbase'],
            detail: 'Express 5 REST routing, JWT authentication middleware, and structured error handling.',
          },
        ],
      },
      {
        id: 'aiml',
        label: 'AI / ML',
        quadrant: 'SW',
        accent: '#FFB347',
        nodes: [
          {
            id: 'pytorch',
            name: 'PyTorch',
            languages: ['python'],
            projects: ['gpt-from-scratch', 'sentiment-predictor', 'genesis'],
            detail: 'Built a character-level GPT, BiLSTM 28-emotion classifier, and waveform-generating GAN from scratch.',
          },
          {
            id: 'scikit-learn',
            name: 'scikit-learn',
            languages: ['python'],
            projects: [],
            detail: 'Classical ML pipelines, feature preprocessing, baseline modeling, and evaluation.',
          },
          {
            id: 'huggingface',
            name: 'HuggingFace',
            languages: ['python'],
            projects: [],
            detail: 'Model experimentation, datasets, and tokenizer workflows for NLP projects.',
          },
        ],
      },
      {
        id: 'databases',
        label: 'DATABASES',
        quadrant: 'SE',
        accent: '#FF6B2B',
        nodes: [
          {
            id: 'postgresql',
            name: 'PostgreSQL',
            languages: ['sql'],
            projects: [],
            detail: 'Primary relational database for normalized schemas, constraints, and complex queries.',
          },
          {
            id: 'mysql',
            name: 'MySQL',
            languages: ['sql'],
            projects: [],
            detail: 'Relational data modeling and transactional backend CRUD workflows.',
          },
          {
            id: 'mongodb',
            name: 'MongoDB',
            languages: ['js-ts'],
            projects: ['backendbase'],
            detail: 'Document modeling and multi-stage aggregation pipelines powering BackendBase.',
          },
          {
            id: 'firebase',
            name: 'Firebase',
            languages: ['dart', 'js-ts'],
            projects: ['my-notes'],
            detail: 'Realtime cloud sync and lightweight auth integration for mobile and web prototypes.',
          },
          {
            id: 'neon',
            name: 'Neon',
            languages: ['sql'],
            projects: [],
            detail: 'Serverless branching Postgres backing modern cloud web deployments.',
          },
        ],
      },
    ],
    deployment: {
      id: 'deployment',
      label: 'DEPLOYMENT & DEVOPS',
      accent: '#7B93FF',
      nodes: [
        {
          id: 'git',
          name: 'Git',
          connectsToSectors: ['frontend', 'backend', 'aiml', 'databases'],
          projects: ['gpt-from-scratch', 'backendbase'],
          detail: 'Branching, history management, and version control across all 21+ repositories.',
        },
        {
          id: 'github',
          name: 'GitHub',
          connectsToSectors: ['frontend', 'backend', 'aiml', 'databases'],
          projects: [],
          detail: `Hosts open-source repos, Actions workflows, and ${githubStats.yearlyCommits} annual contributions.`,
        },
        {
          id: 'vercel',
          name: 'Vercel',
          connectsToSectors: ['frontend'],
          projects: [],
          detail: 'Zero-config edge hosting and preview deploys for React and Vite frontends.',
        },
        {
          id: 'docker',
          name: 'Docker',
          connectsToSectors: ['backend', 'aiml', 'databases'],
          projects: [],
          detail: 'Reproducible containerized environments for APIs, ML runtimes, and databases.',
        },
        {
          id: 'render',
          name: 'Render',
          connectsToSectors: ['backend', 'databases'],
          projects: [],
          detail: 'Cloud hosting for Node.js/Express APIs and managed relational databases.',
        },
      ],
    },
    connections: {
      languageToSkills: [
        { from: 'python', to: 'pytorch' },
        { from: 'python', to: 'scikit-learn' },
        { from: 'python', to: 'huggingface' },
        { from: 'js-ts', to: 'react' },
        { from: 'js-ts', to: 'tailwind' },
        { from: 'js-ts', to: 'nodejs' },
        { from: 'js-ts', to: 'express' },
        { from: 'js-ts', to: 'mongodb' },
        { from: 'js-ts', to: 'firebase' },
        { from: 'dart', to: 'flutter' },
        { from: 'dart', to: 'firebase' },
        { from: 'sql', to: 'postgresql' },
        { from: 'sql', to: 'mysql' },
        { from: 'sql', to: 'neon' },
      ],
      skillToProjects: [
        { skillId: 'python', projectId: 'gpt-from-scratch' },
        { skillId: 'python', projectId: 'sentiment-predictor' },
        { skillId: 'python', projectId: 'genesis' },
        { skillId: 'js-ts', projectId: 'backendbase' },
        { skillId: 'js-ts', projectId: 'cheiron' },
        { skillId: 'dart', projectId: 'my-notes' },
        { skillId: 'react', projectId: 'cheiron' },
        { skillId: 'flutter', projectId: 'my-notes' },
        { skillId: 'nodejs', projectId: 'backendbase' },
        { skillId: 'nodejs', projectId: 'cheiron' },
        { skillId: 'express', projectId: 'backendbase' },
        { skillId: 'pytorch', projectId: 'gpt-from-scratch' },
        { skillId: 'pytorch', projectId: 'sentiment-predictor' },
        { skillId: 'pytorch', projectId: 'genesis' },
        { skillId: 'mongodb', projectId: 'backendbase' },
        { skillId: 'firebase', projectId: 'my-notes' },
        { skillId: 'git', projectId: 'gpt-from-scratch' },
        { skillId: 'git', projectId: 'backendbase' },
      ],
      deploymentToSectors: [
        { nodeId: 'git', sectorId: 'frontend' },
        { nodeId: 'git', sectorId: 'backend' },
        { nodeId: 'git', sectorId: 'aiml' },
        { nodeId: 'git', sectorId: 'databases' },
        { nodeId: 'github', sectorId: 'frontend' },
        { nodeId: 'github', sectorId: 'backend' },
        { nodeId: 'github', sectorId: 'aiml' },
        { nodeId: 'github', sectorId: 'databases' },
        { nodeId: 'vercel', sectorId: 'frontend' },
        { nodeId: 'docker', sectorId: 'backend' },
        { nodeId: 'docker', sectorId: 'aiml' },
        { nodeId: 'docker', sectorId: 'databases' },
        { nodeId: 'render', sectorId: 'backend' },
        { nodeId: 'render', sectorId: 'databases' },
      ],
    },
  },

  projects: [
    {
      id: 'gpt-from-scratch',
      title: 'GPT From Scratch',
      planetType: 'lava',
      tagline: 'Character-level Generative Pre-Trained Transformer in PyTorch.',
      description:
        'A character-level Generative Pre-Trained Transformer (GPT) built from scratch in PyTorch and trained on the Tiny Shakespeare dataset to generate text.',
      tools: ['PyTorch', 'Python', 'Transformer', 'Jupyter'],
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
      github: 'https://github.com/yay1503/BackendBase',
      live: null,
    },
    {
      id: 'cheiron',
      title: 'CHEIRON',
      planetType: 'ringed',
      tagline: 'Real-time P2P video and gesture arena built with React & Node.js.',
      description:
        'Interactive real-time peer-to-peer video and gesture arena combining a responsive React frontend with a low-latency Node.js signaling backend.',
      tools: ['JavaScript', 'React', 'Node.js'],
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
      github: 'https://github.com/yay1503/My_Notes',
      live: null,
    },
  ],

  contact: {
    email: 'jaypranil1503@gmail.com',
    github: 'https://github.com/yay1503',
    linkedin: 'https://linkedin.com/in/your-handle',
    web3formsKey: 'YOUR_WEB3FORMS_ACCESS_KEY', // free key from https://web3forms.com
  },

  education: [
    {
      id: 'school',
      stage: 'LAUNCH',
      planetType: 'moon',
      color: '#94a3b8', // soft grey-blue
      institution: 'Anand Ashram English High School',
      years: '2012 – 2022',
      subtitle: 'Secondary Education',
      result: '94.00%',
      summary: 'Built a strong foundation in mathematics, science, and analytical problem solving.',
      details: [
        'Graduated with 94.00% aggregate score',
        'Developed early interest in computing and engineering fundamentals',
      ],
    },
    {
      id: 'junior-college',
      stage: 'STAGE 02',
      planetType: 'ringed',
      color: '#2dd4bf', // teal & violet
      institution: 'Deep Global School',
      years: '2022 – 2024',
      subtitle: 'Higher Secondary · Science',
      result: '90.00%',
      summary: 'Focused on physics, chemistry, and mathematics alongside competitive engineering prep.',
      details: [
        'Graduated with 90.00% aggregate score',
        'Cleared JEE Advanced to secure admission at IIT Jodhpur',
      ],
    },
    {
      id: 'iit-jodhpur',
      stage: 'YOU ARE HERE',
      planetType: 'star',
      color: '#f59e0b', // warm gold & orange
      institution: 'IIT Jodhpur',
      years: '2025 – PRESENT',
      subtitle: 'B.Tech in Electronics Engineering',
      cgpa: 8.85,
      cgpaScale: 10,
      summary: 'Pursuing B.Tech in Electronics Engineering while building deep learning systems, C++ tools, and full-stack AI apps.',
      highlights: [
        'Core Coursework: DSA, Machine Learning, Signals & Systems',
        'Systems & AI: From-scratch PyTorch Transformers, GANs & C++ AST Parsers',
        `Open-Source & Engineering: Active GitHub contributor (${githubStats.yearlySummary})`,
      ],
    },
  ],
};