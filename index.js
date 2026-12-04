
import express from 'express'
import { MongoClient, ObjectId } from 'mongodb';
import 'dotenv/config'
import cors from 'cors';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const app = express()
const PORT = process.env.PORT ? Number(process.env.PORT) : 8000;
app.use(cors());
app.use(express.json());

const client = new MongoClient(process.env.MONGODB_URI)

export async function connectToMongoDB() {
    try {
        await client.connect();
        console.log("You have successfully connected to MongoDB!");
        return client;
    } catch (err) {
        console.dir(err)
        throw err
    }
}

const mongoClient = await connectToMongoDB()

const db = mongoClient.db("BookLibrary")
const allBookcollection = db.collection('allBook')
const borrowCollection = db.collection('borrows')


await allBookcollection.updateMany(
    {},
    [
        {
            $set: {
                copiesLeft: {
                    $ifNull: ['$copiesLeft', { $ifNull: ['$copies', 0] }]
                },
                borrowed: {
                    $ifNull: ['$borrowed', 0]
                }
            }
        }
    ]
)

await borrowCollection.updateMany(
    { returned: { $exists: false } },
    { $set: { returned: false } }
)

await borrowCollection.createIndex(
    { bookId: 1, userEmail: 1 },
    {
        unique: true,
        partialFilterExpression: {
            returned: false
        }
    }
)


// const JWKS_URL =
//     process.env.CLIENT_JWK_URL;



const JWKS = createRemoteJWKSet(
    new URL(`${process.env.CLIENT_JWK_URL.replace(/\/$/, '')}/api/auth/jwks`)
);

const verifyApiToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;


    if (!authHeader) {
        return res.status(401).json({ msg: "Unauthorized!", error: "Missing Authorization header" });
    }


    const parts = authHeader.split(" ");
    const scheme = parts[0];
    const token = parts[1];

    if (scheme !== "Bearer" || !token || parts.length !== 2) {
        return res.status(401).json({ msg: "Unauthorized!", error: "Malformed Authorization header; expected 'Bearer <token>'" });
    }

    try {

        const { payload } = await jwtVerify(token, JWKS);

        if (!payload.email) {
            return res.status(401).json({
                msg: "Unauthorized!",
                error: "Token does not contain user email"
            });
        }

        req.user = payload;
        next();
    } catch (error) {

        const message = error && error.message ? error.message : String(error);
        console.error("Token verification failed:", message);
        return res.status(401).json({ msg: "Token not verified", error: message });
    }
};


const getUserEmail = (req) => {
    return String(req.user.email).trim().toLowerCase();
};



// new book add
// POST http://localhost:8000/add-book

app.post('/add-book', verifyApiToken, async (req, res) => {
    try {
        const data = req.body

        const copies = Number(data.copies)
        const copiesLeft = Number(data.copiesLeft ?? copies)
        const borrowed = Number(data.borrowed ?? 0)

        if (
            !Number.isInteger(copies) ||
            !Number.isInteger(copiesLeft) ||
            !Number.isInteger(borrowed) ||
            copies < 0 ||
            copiesLeft < 0 ||
            borrowed < 0 ||
            copiesLeft + borrowed > copies
        ) {
            return res.status(400).send({
                message: 'Invalid book copies information'
            })
        }

        data.copies = copies
        data.copiesLeft = copiesLeft
        data.borrowed = borrowed

        const result = await allBookcollection.insertOne(data)
        res.status(201).send(result)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to add book' })
    }
})



// all book api
//  http://localhost:8000/all-books

app.get('/all-books', verifyApiToken, async (req, res) => {
    try {
        const all_book = await allBookcollection.find({}).sort({ _id: -1 }).toArray()
        res.send(all_book);
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch books' })
    }
})



//  new arrivals 
// http://localhost:8000/new-arrivals

app.get('/new-arrivals', async (req, res) => {
    try {
        const newBooks = await allBookcollection.find({}).sort({ _id: -1 }).limit(6).toArray()
        res.send(newBooks)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch new arrivals' })
    }
})



// most popular books)
// http://localhost:8000/popular-books

app.get('/popular-books', async (req, res) => {
    try {
        const [books, borrowGroups] = await Promise.all([
            allBookcollection.find({}).toArray(),
            borrowCollection.aggregate([
                { $group: { _id: '$bookId', borrowCount: { $sum: 1 } } },
            ]).toArray(),
        ])


        const borrowCounts = new Map()
        for (const group of borrowGroups) {
            const bookId = String(group._id)
            borrowCounts.set(bookId, (borrowCounts.get(bookId) || 0) + group.borrowCount)
        }

        const popularBooks = books
            .map((book) => ({
                ...book,
                borrowCount: borrowCounts.get(String(book._id)) || 0,
            }))
            .sort((a, b) =>
                b.borrowCount - a.borrowCount ||
                (Number(b.borrowed) || 0) - (Number(a.borrowed) || 0) ||
                String(b._id).localeCompare(String(a._id))
            )
            .slice(0, 6)

        res.send(popularBooks)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch popular books' })
    }
})


// book delete api
//  http://localhost:8000/delete-book/:id

app.delete('/delete-book/:id', verifyApiToken, async (req, res) => {
    try {
        const { id } = req.params

        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: 'Invalid book id' })
        }

        const result = await allBookcollection.deleteOne({
            _id: new ObjectId(id),
            borrowed: 0
        })

        if (result.deletedCount === 0) {
            const book = await allBookcollection.findOne({
                _id: new ObjectId(id)
            })

            if (!book) {
                return res.status(404).send({ message: 'Book not found' })
            }

            return res.status(400).send({
                message: 'Cannot delete a book that is currently borrowed'
            })
        }

        res.send({ message: 'Book deleted', id })
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to delete book' })
    }
})



// borrow book api
// POST http://localhost:8000/borrow-book

app.post('/borrow-book', verifyApiToken, async (req, res) => {
    const session = mongoClient.startSession()

    try {
        const { bookId } = req.body
        const userEmail = getUserEmail(req)
        const userName = req.user.name || ''

        if (!bookId) {
            return res.status(400).send({ message: 'bookId required' })
        }

        if (!ObjectId.isValid(bookId)) {
            return res.status(400).send({ message: 'Invalid book id' })
        }

        const bookObjectId = new ObjectId(bookId)

        let borrowId

        await session.withTransaction(async () => {

            const already = await borrowCollection.findOne({
                bookId: bookObjectId,
                userEmail,
                returned: false,
            }, { session })

            if (already) {
                throw new Error('ALREADY_BORROWED')
            }

            const book = await allBookcollection.findOne({
                _id: bookObjectId
            }, { session })

            if (!book) {
                throw new Error('BOOK_NOT_FOUND')
            }

            const stockUpdate = await allBookcollection.updateOne(
                {
                    _id: bookObjectId,
                    copiesLeft: { $gt: 0 }
                },
                {
                    $inc: {
                        copiesLeft: -1,
                        borrowed: 1
                    }
                },
                { session }
            )

            if (stockUpdate.modifiedCount === 0) {
                throw new Error('NO_COPIES_LEFT')
            }

            const result = await borrowCollection.insertOne({
                bookId: bookObjectId,
                bookTitle: book.title,
                userEmail,
                userName,
                borrowedAt: new Date(),
                returned: false,
            }, { session })

            borrowId = result.insertedId
        })

        res.status(201).send({
            success: true,
            borrowId
        })

    } catch (err) {
        console.dir(err)

        if (
            err.message === 'ALREADY_BORROWED' ||
            err.code === 11000
        ) {
            return res.status(400).send({
                message: 'You already borrowed this book'
            })
        }

        if (err.message === 'BOOK_NOT_FOUND') {
            return res.status(404).send({
                message: 'Book not found'
            })
        }

        if (err.message === 'NO_COPIES_LEFT') {
            return res.status(400).send({
                message: 'No copies left'
            })
        }

        res.status(500).send({ message: 'Borrow failed' })

    } finally {
        await session.endSession()
    }
})



// borroe list
// http://localhost:8000/my-borrows

app.get('/my-borrows', verifyApiToken, async (req, res) => {
    try {
        const email = getUserEmail(req)

        const list = await borrowCollection
            .find({ userEmail: email })
            .sort({ borrowedAt: -1 })
            .toArray()

        res.send(list)
    } catch (err) {
        console.dir(err)
        res.status(500).send({ message: 'Failed to fetch borrows' })
    }
})



// return book api 
//  http://localhost:8000/return-book

app.post('/return-book', verifyApiToken, async (req, res) => {
    const session = mongoClient.startSession()

    try {
        const { borrowId } = req.body
        const userEmail = getUserEmail(req)

        if (!borrowId || !ObjectId.isValid(borrowId)) {
            return res.status(400).send({ message: 'Invalid borrow id' })
        }

        const borrowObjectId = new ObjectId(borrowId)

        let returnSuccess = false

        await session.withTransaction(async () => {

            const record = await borrowCollection.findOne({
                _id: borrowObjectId,
                userEmail,
                returned: false
            }, { session })

            if (!record) {
                return
            }

            const updateBorrow = await borrowCollection.updateOne(
                {
                    _id: borrowObjectId,
                    userEmail,
                    returned: false
                },
                {
                    $set: {
                        returned: true,
                        returnedAt: new Date()
                    }
                },
                { session }
            )

            if (updateBorrow.modifiedCount === 0) {
                return
            }

            const bookUpdate = await allBookcollection.updateOne(
                {
                    _id: record.bookId
                },
                {
                    $inc: {
                        copiesLeft: 1,
                        borrowed: -1
                    }
                },
                { session }
            )

            if (bookUpdate.matchedCount === 0) {
                throw new Error('BOOK_NOT_FOUND')
            }

            returnSuccess = true
        })

        if (!returnSuccess) {
            return res.status(404).send({
                message: 'Active borrow record not found'
            })
        }

        res.send({ success: true })

    } catch (err) {
        console.dir(err)

        res.status(500).send({ message: 'Return failed' })

    } finally {
        await session.endSession()
    }
})




//  http://localhost:8000

app.get("/", (req, res) => {
    res.send({ message: 'Server is running fine!' })
})


app.listen(PORT, () => {
    console.log(`Server is running at ${PORT}`)
})

export default app;
