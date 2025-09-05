const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Configuração do multer para upload de fotos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../uploads/teachers');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 5 * 1024 * 1024 // 5MB
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Apenas arquivos de imagem são permitidos.'));
    }
  }
});

/**
 * GET /api/teachers
 * Listar professores com filtros e paginação
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('search').optional().isLength({ min: 1 }).withMessage('Busca deve ter pelo menos 1 caractere.'),
  query('subject').optional().isLength({ min: 1 }).withMessage('Matéria inválida.'),
  query('status').optional().isIn(['ACTIVE', 'INACTIVE']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Parâmetros inválidos.',
        details: errors.array()
      });
    }

    const {
      page = 1,
      limit = 10,
      search,
      subject,
      status
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { subject: { contains: search, mode: 'insensitive' } }
      ];
    }
    
    if (status) {
      where.status = status;
    }
    
    if (subject) {
      where.subject = { contains: subject, mode: 'insensitive' };
    }

    // Buscar professores
    const [teachers, total] = await Promise.all([
      prisma.teacher.findMany({
        where,
        skip,
        take,
        include: {
          classes: {
            where: { status: 'ACTIVE' },
            select: {
              id: true,
              name: true,
              year: true,
              semester: true,
              _count: {
                select: {
                  enrollments: {
                    where: { status: 'ACTIVE' }
                  }
                }
              }
            }
          },
          _count: {
            select: {
              classes: true
            }
          }
        },
        orderBy: { name: 'asc' }
      }),
      prisma.teacher.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      teachers,
      pagination: {
        page: parseInt(page),
        limit: take,
        total,
        totalPages,
        hasNext: parseInt(page) < totalPages,
        hasPrev: parseInt(page) > 1
      }
    });
  } catch (error) {
    console.error('Erro ao listar professores:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/teachers/:id
 * Obter professor por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const teacher = await prisma.teacher.findUnique({
      where: { id },
      include: {
        classes: {
          include: {
            _count: {
              select: {
                enrollments: {
                  where: { status: 'ACTIVE' }
                }
              }
            }
          },
          orderBy: { name: 'asc' }
        }
      }
    });

    if (!teacher) {
      return res.status(404).json({
        error: 'Professor não encontrado.'
      });
    }

    res.json({ teacher });
  } catch (error) {
    console.error('Erro ao buscar professor:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/teachers
 * Criar novo professor
 */
router.post('/', [
  authenticateToken,
  requireAdmin,
  upload.single('photo'),
  body('name').isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('email').isEmail().normalizeEmail().withMessage('Email inválido.'),
  body('phone').optional().isLength({ min: 10 }).withMessage('Telefone inválido.'),
  body('birthDate').optional().isISO8601().withMessage('Data de nascimento inválida.'),
  body('address').optional().isLength({ min: 1 }).withMessage('Endereço inválido.'),
  body('subject').optional().isLength({ min: 1 }).withMessage('Matéria inválida.'),
  body('specialization').optional().isLength({ min: 1 }).withMessage('Especialização inválida.'),
  body('hireDate').optional().isISO8601().withMessage('Data de contratação inválida.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'ON_LEAVE']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      name,
      email,
      phone,
      birthDate,
      address,
      subject,
      specialization,
      hireDate,
      status = 'ACTIVE'
    } = req.body;

    // Verificar se email já existe
    const existingTeacher = await prisma.teacher.findUnique({
      where: { email }
    });

    if (existingTeacher) {
      return res.status(400).json({
        error: 'Email já está em uso.'
      });
    }

    // Preparar dados do professor
    const teacherData = {
      name,
      email,
      phone: phone || null,
      birthDate: birthDate ? new Date(birthDate) : null,
      address: address || null,
      subject: subject || null,
      specialization: specialization || null,
      hireDate: hireDate ? new Date(hireDate) : null,
      status,
      photoUrl: req.file ? `/uploads/teachers/${req.file.filename}` : null
    };

    // Criar professor
    const teacher = await prisma.teacher.create({
      data: teacherData,
      include: {
        classes: true
      }
    });

    res.status(201).json({
      message: 'Professor criado com sucesso.',
      teacher
    });
  } catch (error) {
    console.error('Erro ao criar professor:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * PUT /api/teachers/:id
 * Atualizar professor
 */
router.put('/:id', [
  authenticateToken,
  requireAdmin,
  upload.single('photo'),
  body('name').optional().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('email').optional().isEmail().normalizeEmail().withMessage('Email inválido.'),
  body('phone').optional().isLength({ min: 10 }).withMessage('Telefone inválido.'),
  body('birthDate').optional().isISO8601().withMessage('Data de nascimento inválida.'),
  body('address').optional().isLength({ min: 1 }).withMessage('Endereço inválido.'),
  body('subject').optional().isLength({ min: 1 }).withMessage('Matéria inválida.'),
  body('specialization').optional().isLength({ min: 1 }).withMessage('Especialização inválida.'),
  body('hireDate').optional().isISO8601().withMessage('Data de contratação inválida.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'ON_LEAVE']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { id } = req.params;
    const {
      name,
      email,
      phone,
      birthDate,
      address,
      subject,
      specialization,
      hireDate,
      status
    } = req.body;

    // Verificar se professor existe
    const existingTeacher = await prisma.teacher.findUnique({
      where: { id }
    });

    if (!existingTeacher) {
      return res.status(404).json({
        error: 'Professor não encontrado.'
      });
    }

    // Verificar conflito de email
    if (email && email !== existingTeacher.email) {
      const emailConflict = await prisma.teacher.findUnique({
        where: { email }
      });

      if (emailConflict) {
        return res.status(400).json({
          error: 'Email já está em uso.'
        });
      }
    }

    // Preparar dados de atualização
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (email !== undefined) updateData.email = email;
    if (phone !== undefined) updateData.phone = phone || null;
    if (birthDate !== undefined) updateData.birthDate = birthDate ? new Date(birthDate) : null;
    if (address !== undefined) updateData.address = address || null;
    if (subject !== undefined) updateData.subject = subject || null;
    if (specialization !== undefined) updateData.specialization = specialization || null;
    if (hireDate !== undefined) updateData.hireDate = hireDate ? new Date(hireDate) : null;
    if (status !== undefined) updateData.status = status;
    if (req.file) updateData.photoUrl = `/uploads/teachers/${req.file.filename}`;

    // Atualizar professor
    const teacher = await prisma.teacher.update({
      where: { id },
      data: updateData,
      include: {
        classes: {
          include: {
            _count: {
              select: {
                enrollments: {
                  where: { status: 'ACTIVE' }
                }
              }
            }
          }
        }
      }
    });

    res.json({
      message: 'Professor atualizado com sucesso.',
      teacher
    });
  } catch (error) {
    console.error('Erro ao atualizar professor:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * DELETE /api/teachers/:id
 * Excluir professor
 */
router.delete('/:id', [authenticateToken, requireAdmin], async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar se professor existe
    const teacher = await prisma.teacher.findUnique({
      where: { id },
      include: {
        classes: true
      }
    });

    if (!teacher) {
      return res.status(404).json({
        error: 'Professor não encontrado.'
      });
    }

    // Verificar se professor tem turmas ativas
    const activeClasses = await prisma.class.count({
      where: {
        teacherId: id,
        status: 'ACTIVE'
      }
    });

    if (activeClasses > 0) {
      return res.status(400).json({
        error: 'Não é possível excluir professor com turmas ativas. Remova ou transfira as turmas primeiro.'
      });
    }

    // Remover professor das turmas (definir teacherId como null)
    await prisma.class.updateMany({
      where: { teacherId: id },
      data: { teacherId: null }
    });

    // Excluir professor
    await prisma.teacher.delete({
      where: { id }
    });

    // Remover foto se existir
    if (teacher.photoUrl) {
      const photoPath = path.join(__dirname, '../../', teacher.photoUrl);
      if (fs.existsSync(photoPath)) {
        fs.unlinkSync(photoPath);
      }
    }

    res.json({
      message: 'Professor excluído com sucesso.'
    });
  } catch (error) {
    console.error('Erro ao excluir professor:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/teachers/subjects/list
 * Listar matérias únicas dos professores
 */
router.get('/subjects/list', authenticateToken, async (req, res) => {
  try {
    const subjects = await prisma.teacher.findMany({
      where: {
        subject: { not: null },
        status: 'ACTIVE'
      },
      select: {
        subject: true
      },
      distinct: ['subject']
    });

    const subjectList = subjects
      .map(t => t.subject)
      .filter(Boolean)
      .sort();

    res.json({ subjects: subjectList });
  } catch (error) {
    console.error('Erro ao listar matérias:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;