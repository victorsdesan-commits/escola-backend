const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

/**
 * Gerar token JWT
 */
const generateToken = (userId) => {
  return jwt.sign(
    { userId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

/**
 * POST /api/auth/login
 * Login do usuário
 */
router.post('/login', [
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Email inválido.'),
  body('password')
    .isLength({ min: 6 })
    .withMessage('Senha deve ter pelo menos 6 caracteres.')
], async (req, res) => {
  try {
    // Verificar erros de validação
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { email, password } = req.body;

    // Buscar usuário
    const user = await prisma.user.findUnique({
      where: { email }
    });

    if (!user) {
      return res.status(401).json({
        error: 'Email ou senha incorretos.'
      });
    }

    // Verificar senha
    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({
        error: 'Email ou senha incorretos.'
      });
    }

    // Gerar token
    const token = generateToken(user.id);

    // Retornar dados do usuário (sem senha) e token
    const { password: _, ...userWithoutPassword } = user;
    
    res.json({
      message: 'Login realizado com sucesso.',
      user: userWithoutPassword,
      token
    });
  } catch (error) {
    console.error('Erro no login:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/auth/register
 * Registro de novo usuário (apenas admin pode criar)
 */
router.post('/register', [
  authenticateToken,
  body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Email inválido.'),
  body('password')
    .isLength({ min: 6 })
    .withMessage('Senha deve ter pelo menos 6 caracteres.'),
  body('name')
    .isLength({ min: 2 })
    .withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('role')
    .isIn(['ADMIN', 'TEACHER'])
    .withMessage('Tipo de usuário inválido.')
], async (req, res) => {
  try {
    // Verificar se é admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({
        error: 'Apenas administradores podem criar usuários.'
      });
    }

    // Verificar erros de validação
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { email, password, name, role } = req.body;

    // Verificar se email já existe
    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      return res.status(400).json({
        error: 'Email já está em uso.'
      });
    }

    // Hash da senha
    const hashedPassword = await bcrypt.hash(password, 10);

    // Criar usuário
    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        name,
        role
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true
      }
    });

    res.status(201).json({
      message: 'Usuário criado com sucesso.',
      user
    });
  } catch (error) {
    console.error('Erro no registro:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/auth/me
 * Obter dados do usuário logado
 */
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        updatedAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        error: 'Usuário não encontrado.'
      });
    }

    res.json({ user });
  } catch (error) {
    console.error('Erro ao buscar usuário:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/auth/me
 * Obter dados do usuário logado
 */
router.get('/me', authenticateToken, async (req, res) => {
  try {
    // Buscar usuário sem senha
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        updatedAt: true
      }
    });

    if (!user) {
      return res.status(404).json({
        error: 'Usuário não encontrado.'
      });
    }

    res.json({
      user
    });
  } catch (error) {
    console.error('Erro ao buscar usuário:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * PUT /api/auth/change-password
 * Alterar senha do usuário logado
 */
router.put('/change-password', [
  authenticateToken,
  body('currentPassword')
    .isLength({ min: 6 })
    .withMessage('Senha atual é obrigatória.'),
  body('newPassword')
    .isLength({ min: 6 })
    .withMessage('Nova senha deve ter pelo menos 6 caracteres.')
], async (req, res) => {
  try {
    // Verificar erros de validação
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { currentPassword, newPassword } = req.body;

    // Buscar usuário com senha
    const user = await prisma.user.findUnique({
      where: { id: req.user.id }
    });

    if (!user) {
      return res.status(404).json({
        error: 'Usuário não encontrado.'
      });
    }

    // Verificar senha atual
    const isValidPassword = await bcrypt.compare(currentPassword, user.password);
    if (!isValidPassword) {
      return res.status(400).json({
        error: 'Senha atual incorreta.'
      });
    }

    // Hash da nova senha
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);

    // Atualizar senha
    await prisma.user.update({
      where: { id: req.user.id },
      data: { password: hashedNewPassword }
    });

    res.json({
      message: 'Senha alterada com sucesso.'
    });
  } catch (error) {
    console.error('Erro ao alterar senha:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/auth/refresh
 * Renovar token JWT
 */
router.post('/refresh', authenticateToken, async (req, res) => {
  try {
    // Gerar novo token
    const newToken = generateToken(req.user.id);

    res.json({
      message: 'Token renovado com sucesso.',
      token: newToken
    });
  } catch (error) {
    console.error('Erro ao renovar token:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;