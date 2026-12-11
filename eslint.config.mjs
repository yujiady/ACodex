import js from '@eslint/js';

export default [
  {
    ignores: ['node_modules/**', 'artifacts/**', 'build/**', 'dist/**', '**/*.min.js']
  },
  js.configs.recommended,
  {
    files: ['**/*.cjs', '**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module'
    },
    rules: {
      // 基础正确性
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
      'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-shadow': 'warn',
      'no-implicit-globals': 'error',
      'no-return-await': 'error',
      'no-throw-literal': 'error',
      'require-atomic-updates': 'off',

      // 风格（Airbnb 常用项，行宽放宽）
      'max-len': ['error', { code: 120, ignoreComments: true, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreUrls: true, ignoreRegExpLiterals: true }],
      'max-statements-per-line': ['error', { max: 1 }],
      curly: ['error', 'multi-line'],
      semi: ['error', 'always'],
      quotes: ['error', 'single', { avoidEscape: true, allowTemplateLiterals: true }],
      indent: ['error', 2, { SwitchCase: 1, ignoredNodes: ['TemplateLiteral *'] }],
      'comma-dangle': ['error', 'never'],
      'no-trailing-spaces': 'error',
      'no-multiple-empty-lines': ['error', { max: 1, maxEOF: 1 }],
      'eol-last': ['error', 'always'],
      'space-before-blocks': 'error',
      'keyword-spacing': 'error',
      'object-curly-spacing': ['error', 'always'],
      'array-bracket-spacing': ['error', 'never'],
      'computed-property-spacing': ['error', 'never'],
      'space-infix-ops': 'error',
      'arrow-spacing': 'error',
      'no-multi-spaces': ['error', { ignoreEOLComments: true }],
      'no-else-return': ['error', { allowElseIf: true }],
      'object-shorthand': ['error', 'properties'],
      'prefer-object-spread': 'error',
      'no-useless-rename': 'error',
      'no-lonely-if': 'error',
      'no-nested-ternary': 'off',

      // 复杂度提示（不阻断构建，用于重构参考）
      complexity: ['warn', 20],
      'max-depth': ['warn', 6],
      'max-params': ['warn', 6]
    }
  },
  {
    // 主进程与脚本运行在 Node 环境
    files: ['electron/**/*.cjs', 'scripts/**/*.cjs', 'tests/**/*.cjs', 'eslint.config.mjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'writable',
        exports: 'writable',
        __dirname: 'readonly',
        __filename: 'readonly',
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setImmediate: 'readonly',
        ReadableStream: 'readonly',
        WritableStream: 'readonly',
        TransformStream: 'readonly',
        clearImmediate: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        performance: 'readonly',
        fetch: 'readonly',
        structuredClone: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        Response: 'readonly',
        Request: 'readonly',
        Headers: 'readonly',
        Blob: 'readonly',
        FormData: 'readonly',
        queueMicrotask: 'readonly',
        globalThis: 'readonly'
      }
    }
  },
  {
    // 渲染层运行在浏览器环境
    files: ['src/**/*.js', 'src/**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        window: 'readonly',
        document: 'readonly',
        location: 'readonly',
        innerWidth: 'readonly',
        innerHeight: 'readonly',
        MutationObserver: 'readonly',
        CSS: 'readonly',
        confirm: 'readonly',
        alert: 'readonly',
        history: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        getComputedStyle: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        AbortController: 'readonly',
        performance: 'readonly',
        matchMedia: 'readonly',
        ResizeObserver: 'readonly',
        IntersectionObserver: 'readonly',
        HTMLElement: 'readonly',
        Node: 'readonly',
        Event: 'readonly',
        CustomEvent: 'readonly',
        DOMParser: 'readonly',
        Image: 'readonly',
        FileReader: 'readonly',
        Blob: 'readonly',
        File: 'readonly',
        FormData: 'readonly',
        crypto: 'readonly',
        globalThis: 'readonly',
        structuredClone: 'readonly'
      }
    }
  },
  {
    // 测试与脚本允许输出进度信息
    files: ['tests/**/*.cjs', 'scripts/**/*.cjs'],
    rules: { 'no-console': 'off', 'max-statements-per-line': 'off', 'max-len': 'off' }
  },
  {
    // 界面测试在 vm 沙箱里加载渲染层模块，同时可见 Node 与浏览器全局
    files: ['tests/**/*.cjs'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        screen: 'readonly',
        location: 'readonly',
        history: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        outerWidth: 'readonly',
        outerHeight: 'readonly',
        innerWidth: 'readonly',
        innerHeight: 'readonly',
        MutationObserver: 'readonly',
        ResizeObserver: 'readonly',
        IntersectionObserver: 'readonly',
        getComputedStyle: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        matchMedia: 'readonly',
        confirm: 'readonly',
        alert: 'readonly',
        crypto: 'readonly',
        DOMParser: 'readonly',
        HTMLElement: 'readonly',
        Node: 'readonly',
        Event: 'readonly',
        CustomEvent: 'readonly',
        Image: 'readonly',
        FileReader: 'readonly',
        File: 'readonly',
        FormData: 'readonly',
        CSS: 'readonly',
        atob: 'readonly',
        btoa: 'readonly',
        DataTransfer: 'readonly',
        ClipboardEvent: 'readonly',
        DragEvent: 'readonly',
        KeyboardEvent: 'readonly',
        MouseEvent: 'readonly',
        NodeFilter: 'readonly',
        PerformanceObserver: 'readonly'
      }
    },
    // 测试用例常把整段场景写在一个函数里，嵌套回调也刻意复用外层命名。
    rules: { complexity: 'off', 'no-useless-escape': 'off', 'no-shadow': 'off' }
  }
];
